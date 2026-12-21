import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import type { ZodType } from "zod";

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

const RETRYABLE_RENAME_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const RENAME_RETRY_DELAYS_MS = [15, 30, 60, 120, 240] as const;

export interface JsonFileOptions {
  rename?: (from: string, to: string) => Promise<void>;
  wait?: (ms: number) => Promise<void>;
}

function isRetryableRenameError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    RETRYABLE_RENAME_CODES.has(String((error as { code?: unknown }).code))
  );
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function renameWithRetry(
  from: string,
  to: string,
  options: JsonFileOptions = {},
): Promise<void> {
  const renameFile = options.rename ?? rename;
  const wait = options.wait ?? waitMs;
  for (let attempt = 0; ; attempt += 1) {
    try {
      await renameFile(from, to);
      return;
    } catch (error) {
      if (!isRetryableRenameError(error) || attempt >= RENAME_RETRY_DELAYS_MS.length) {
        throw error;
      }
      await wait(RENAME_RETRY_DELAYS_MS[attempt]);
    }
  }
}

export class JsonFile<T> {
  readonly filePath: string;
  private readonly schema: ZodType<T>;
  private readonly empty: () => T;
  private readonly renameFile: (from: string, to: string) => Promise<void>;
  private readonly wait: (ms: number) => Promise<void>;
  private value: T | null = null;
  private warning: string | null = null;
  private loaded: Promise<void> | null = null;
  private pending: Promise<void> = Promise.resolve();

  constructor(
    path: string,
    schema: ZodType<T>,
    empty: () => T,
    options: JsonFileOptions = {},
  ) {
    this.filePath = path;
    this.schema = schema;
    this.empty = empty;
    this.renameFile = options.rename ?? rename;
    this.wait = options.wait ?? waitMs;
  }

  async read(): Promise<{ value: T; warning: string | null }> {
    await this.ensureLoaded();
    return { value: this.value as T, warning: this.warning };
  }

  update(mutate: (current: T) => T): Promise<T> {
    const run = async (): Promise<T> => {
      await this.ensureLoaded();
      const next = this.schema.parse(mutate(this.value as T));
      await mkdir(dirname(this.filePath), { recursive: true });
      const tempPath = `${this.filePath}.${randomUUID()}.tmp`;
      await writeFile(tempPath, `${JSON.stringify(next)}\n`, { encoding: "utf8", flag: "wx" });
      await renameWithRetry(tempPath, this.filePath, {
        rename: this.renameFile,
        wait: this.wait,
      });
      this.value = next;
      return next;
    };
    const operation = this.pending.then(run, run);
    this.pending = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  async whenIdle(): Promise<void> {
    await this.pending;
    if (this.loaded) await this.loaded;
  }

  private ensureLoaded(): Promise<void> {
    if (!this.loaded) this.loaded = this.load();
    return this.loaded;
  }

  private async load(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if (!isMissingFile(error)) throw error;
      this.value = this.empty();
      this.warning = null;
      return;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      this.value = this.schema.parse(parsed);
      this.warning = null;
    } catch {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const corruptPath = `${this.filePath}.corrupt-${stamp}`;
      try {
        await renameWithRetry(this.filePath, corruptPath, {
          rename: this.renameFile,
          wait: this.wait,
        });
      } catch (renameError) {
        if (!isMissingFile(renameError)) throw renameError;
      }
      this.value = this.empty();
      this.warning = `数据文件 ${basename(this.filePath)} 已损坏，已另存为 ${basename(corruptPath)}，将从空数据开始。`;
    }
  }
}
