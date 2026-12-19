import { existsSync } from "node:fs";
import type { Stats } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import type { PluginHookRequests } from "@getpaseo/plugin/server";
import type { WorktreePlacementSettings } from "../shared/settings.ts";

export type WorktreeCreateRequest = PluginHookRequests["worktree.create.before"];

export const WORKTREE_DIR_NAME = ".worktree";

const MAX_COLLISION_INDEX = 1000;
const FALLBACK_NAME = "worktree";
const EXCLUDE_ENTRIES = new Set([".worktree", ".worktree/", "/.worktree", "/.worktree/"]);

export interface GitExcludeFsOps {
  stat(path: string): Promise<Pick<Stats, "isDirectory">>;
  mkdir(path: string, options: { recursive: true }): Promise<string | undefined>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, content: string, encoding: "utf8"): Promise<void>;
}

const defaultFsOps: GitExcludeFsOps = { stat, mkdir, readFile, writeFile };

export interface WorktreePlacementDependencies {
  settings: WorktreePlacementSettings;
  pathExists?(path: string): boolean | Promise<boolean>;
  ensureGitExclude?(repoRoot: string): Promise<void>;
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

export function sanitizeWorktreeName(slug: string, branch: string): string {
  const source = slug.trim() || branch.trim();
  const sanitized = source
    .replace(/[/\\<>:"|?*\x00-\x1f]/g, "-")
    .replace(/\.\.+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.\-\s]+|[.\-\s]+$/g, "");
  return sanitized || FALLBACK_NAME;
}

export function hasWorktreeExcludeEntry(content: string): boolean {
  return content.split(/\r?\n/).some((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return false;
    return EXCLUDE_ENTRIES.has(trimmed);
  });
}

export async function ensureGitExcludeEntry(
  repoRoot: string,
  fsOps: GitExcludeFsOps = defaultFsOps,
): Promise<void> {
  const gitPath = join(repoRoot, ".git");
  let gitStat: Pick<Stats, "isDirectory">;
  try {
    gitStat = await fsOps.stat(gitPath);
  } catch (error) {
    if (isMissingFile(error)) return;
    throw error;
  }
  if (!gitStat.isDirectory()) return;

  const infoDir = join(gitPath, "info");
  await fsOps.mkdir(infoDir, { recursive: true });
  const excludePath = join(infoDir, "exclude");
  let existing: string | null = null;
  try {
    existing = await fsOps.readFile(excludePath, "utf8");
  } catch (error) {
    if (!isMissingFile(error)) throw error;
  }
  if (existing !== null && hasWorktreeExcludeEntry(existing)) return;

  const content = existing ?? "";
  const separator = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
  await fsOps.writeFile(excludePath, `${content}${separator}.worktree/\n`, "utf8");
}

export async function handleWorktreeCreateBefore(
  request: WorktreeCreateRequest,
  dependencies: WorktreePlacementDependencies,
): Promise<WorktreeCreateRequest | undefined> {
  if (!dependencies.settings.enabled) return undefined;

  const pathExists = dependencies.pathExists ?? existsSync;
  const ensureGitExclude = dependencies.ensureGitExclude ?? ensureGitExcludeEntry;
  const baseDir = join(request.repoRoot, WORKTREE_DIR_NAME);
  const baseName = sanitizeWorktreeName(request.slug, request.branch);

  let targetPath: string | undefined;
  for (let index = 1; index <= MAX_COLLISION_INDEX; index += 1) {
    const candidateName = index === 1 ? baseName : `${baseName}-${index}`;
    const candidatePath = join(baseDir, candidateName);
    const relativePath = relative(baseDir, candidatePath);
    if (!relativePath || relativePath.startsWith("..") || isAbsolute(relativePath)) {
      throw new Error(`Worktree 目标路径超出 ${baseDir}：${candidatePath}`);
    }
    if (!(await pathExists(candidatePath))) {
      targetPath = candidatePath;
      break;
    }
  }
  if (!targetPath) {
    throw new Error(
      `无法为 Worktree "${baseName}" 找到可用目录：已存在 ${baseName} 及 ${baseName}-2 至 ${baseName}-${MAX_COLLISION_INDEX}。`,
    );
  }

  if (dependencies.settings.addToGitExclude) await ensureGitExclude(request.repoRoot);
  return { ...request, path: targetPath };
}
