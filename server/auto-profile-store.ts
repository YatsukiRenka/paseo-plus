import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { AutoProfileStateSchema, type AutoProfileState } from "../shared/auto-profile-rpc.ts";

type StateListener = (state: AutoProfileState) => void | Promise<void>;

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

export class AutoProfileStateStore {
  private state: AutoProfileState = { lastSelectedProfileId: null };
  private readonly loaded: Promise<void>;
  private pending: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<StateListener>();
  private readonly legacyFilePath: string;
  readonly filePath: string;

  constructor(rootDirectory: string) {
    this.filePath = join(rootDirectory, "plugin-data", "paseo-plus", "auto-profile.json");
    this.legacyFilePath = join(rootDirectory, "plugin-data", "auto-profile", "state.json");
    this.loaded = this.load();
    void this.loaded.catch(() => {});
  }

  async get(): Promise<AutoProfileState> {
    await this.loaded;
    return { ...this.state };
  }

  setLastSelectedProfileId(profileId: string | null): Promise<AutoProfileState> {
    const next = AutoProfileStateSchema.parse({ lastSelectedProfileId: profileId });
    const write = async () => {
      await this.loaded;
      if (this.state.lastSelectedProfileId === next.lastSelectedProfileId) return { ...this.state };
      await mkdir(dirname(this.filePath), { recursive: true });
      const tempPath = this.filePath + "." + randomUUID() + ".tmp";
      await writeFile(tempPath, JSON.stringify(next) + "\n", { encoding: "utf8", flag: "wx" });
      await rename(tempPath, this.filePath);
      this.state = next;
      const notifications = await Promise.allSettled([...this.listeners].map(async (listener) => listener({ ...next })));
      for (const result of notifications) {
        if (result.status === "rejected") console.error("auto-profile: state subscription push failed", result.reason);
      }
      return { ...next };
    };
    const operation = this.pending.then(write, write);
    this.pending = operation;
    return operation;
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async close(): Promise<void> {
    await Promise.allSettled([this.loaded, this.pending]);
    this.listeners.clear();
  }

  private async load(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if (!isMissingFile(error)) throw error;
      await this.loadLegacy();
      return;
    }
    this.state = AutoProfileStateSchema.parse(JSON.parse(raw));
  }

  private async loadLegacy(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.legacyFilePath, "utf8");
    } catch (error) {
      if (!isMissingFile(error)) throw error;
      return;
    }
    try {
      this.state = AutoProfileStateSchema.parse(JSON.parse(raw));
    } catch {
      // Unreadable legacy state is ignored so the new store starts empty.
    }
  }
}
