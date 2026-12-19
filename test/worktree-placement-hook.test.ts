import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import {
  ensureGitExcludeEntry,
  handleWorktreeCreateBefore,
  hasWorktreeExcludeEntry,
  sanitizeWorktreeName,
  WORKTREE_DIR_NAME,
  type GitExcludeFsOps,
  type WorktreeCreateRequest,
  type WorktreePlacementDependencies,
} from "../server/worktree-placement-hook.ts";
import { worktreePlacementSettings, type WorktreePlacementSettings } from "../shared/settings.ts";

const repoRoot = "E:/repo";

function createRequest(overrides: Partial<WorktreeCreateRequest> = {}): WorktreeCreateRequest {
  return {
    kind: "branch-off",
    repoRoot,
    sourceCheckout: repoRoot,
    branch: "feat/auth",
    slug: "feat/auth",
    baseRef: "main",
    path: "E:/paseo/worktrees/feat-auth",
    ...overrides,
  } as WorktreeCreateRequest;
}

type DependencyOptions = {
  settings?: Partial<WorktreePlacementSettings>;
  existing?: string[];
};

function dependencies(options: DependencyOptions = {}) {
  const ensureCalls: string[] = [];
  const existsCalls: string[] = [];
  const existing = new Set(options.existing ?? []);
  const deps: WorktreePlacementDependencies = {
    settings: { enabled: true, addToGitExclude: true, ...options.settings },
    pathExists(path) {
      existsCalls.push(path);
      return existing.has(path);
    },
    async ensureGitExclude(root) {
      ensureCalls.push(root);
    },
  };
  return { deps, ensureCalls, existsCalls };
}

test("Worktree 目录设置为主机级配置且默认关闭、默认写入 exclude", () => {
  assert.equal(worktreePlacementSettings.id, "worktree-placement");
  assert.equal(worktreePlacementSettings.scope, "host");
  assert.equal(worktreePlacementSettings.version, 1);
  assert.deepEqual(worktreePlacementSettings.schema.parse({}), {
    enabled: false,
    addToGitExclude: true,
  });
  assert.deepEqual(worktreePlacementSettings.schema.parse({ enabled: true, addToGitExclude: false }), {
    enabled: true,
    addToGitExclude: false,
  });
});

test("禁用时返回 undefined 且不检查目录也不写入 git exclude", async () => {
  const deps: WorktreePlacementDependencies = {
    settings: { enabled: false, addToGitExclude: true },
    pathExists() { assert.fail("禁用时不应检查目标目录"); },
    ensureGitExclude() { assert.fail("禁用时不应写入 git exclude"); return Promise.resolve(); },
  };
  assert.equal(await handleWorktreeCreateBefore(createRequest(), deps), undefined);
});

test("启用时所有创建类型都改写到 repoRoot/.worktree/ 且保留原字段", async () => {
  const cases: WorktreeCreateRequest[] = [
    createRequest({
      kind: "branch-off", branch: "feat/auth", slug: "feat/auth", baseRef: "main", startPoint: "origin/main",
    } as Partial<WorktreeCreateRequest>),
    createRequest({
      kind: "checkout-branch", branch: "fix/login", slug: "fix-login",
    } as Partial<WorktreeCreateRequest>),
    createRequest({
      kind: "checkout-change-request", branch: "pr/42", slug: "pr-42", baseRef: "main", forge: "github",
      changeRequestNumber: 42, headRef: "feature/branch", headRepositoryOwner: "owner",
      headRepository: "repo", checkoutRefs: [{ remoteName: "origin", remoteRef: "refs/pull/42/head" }],
      pushRemoteUrl: "https://example.com/repo.git", trackOriginHead: true,
    } as Partial<WorktreeCreateRequest>),
    createRequest({
      kind: "checkout-github-pr", branch: "pr/7", slug: "pr-7", baseRef: "main", githubPrNumber: 7,
      headRef: "feature/pr", headRepositoryOwner: "owner",
      checkoutRefs: [{ remoteRef: "refs/pull/7/head" }], trackOriginHead: false,
    } as Partial<WorktreeCreateRequest>),
  ];

  for (const input of cases) {
    const { deps, ensureCalls } = dependencies();
    const result = await handleWorktreeCreateBefore(input, deps);
    const name = sanitizeWorktreeName(input.slug, input.branch);
    assert.deepEqual(result, { ...input, path: join(repoRoot, WORKTREE_DIR_NAME, name) });
    assert.notEqual(result?.path, input.path);
    assert.deepEqual(ensureCalls, [repoRoot]);
  }
});

test("从其他 worktree 创建时仍以 repoRoot 为基准，不嵌套 .worktree/.worktree", async () => {
  const { deps } = dependencies();
  const input = createRequest({
    slug: "nested",
    branch: "feat/nested",
    sourceCheckout: join(repoRoot, WORKTREE_DIR_NAME, "parent"),
  });
  const result = await handleWorktreeCreateBefore(input, deps);
  assert.equal(result?.path, join(repoRoot, WORKTREE_DIR_NAME, "nested"));
  assert.equal(result?.sourceCheckout, join(repoRoot, WORKTREE_DIR_NAME, "parent"));
  assert.equal(result?.path.includes(`${WORKTREE_DIR_NAME}/${WORKTREE_DIR_NAME}`), false);
});

test("目录名清理斜杠、Windows 非法字符、路径穿越并回退到分支名或 worktree", () => {
  assert.equal(sanitizeWorktreeName("feat/auth/v2", "ignored"), "feat-auth-v2");
  assert.equal(sanitizeWorktreeName('a<b>c:d"e|f?g*h\\i', "ignored"), "a-b-c-d-e-f-g-h-i");
  assert.equal(sanitizeWorktreeName("a\x00b\x1fc", "ignored"), "a-b-c");
  assert.equal(sanitizeWorktreeName("../../evil", "ignored"), "evil");
  assert.equal(sanitizeWorktreeName("  feat//auth--v2  ", "ignored"), "feat-auth-v2");
  assert.equal(sanitizeWorktreeName("..--..", "ignored"), "worktree");
  assert.equal(sanitizeWorktreeName("   ", "fix/bug"), "fix-bug");
  assert.equal(sanitizeWorktreeName("", ""), "worktree");
  assert.equal(sanitizeWorktreeName("  ", "\t\n"), "worktree");
});

test("目标目录冲突时依次追加 -2、-3 后缀", async () => {
  const baseDir = join(repoRoot, WORKTREE_DIR_NAME);
  const first = dependencies();
  const firstResult = await handleWorktreeCreateBefore(createRequest({ slug: "feature" }), first.deps);
  assert.equal(firstResult?.path, join(baseDir, "feature"));

  const second = dependencies({ existing: [join(baseDir, "feature")] });
  const secondResult = await handleWorktreeCreateBefore(createRequest({ slug: "feature" }), second.deps);
  assert.equal(secondResult?.path, join(baseDir, "feature-2"));

  const third = dependencies({ existing: [join(baseDir, "feature"), join(baseDir, "feature-2")] });
  const thirdResult = await handleWorktreeCreateBefore(createRequest({ slug: "feature" }), third.deps);
  assert.equal(thirdResult?.path, join(baseDir, "feature-3"));
});

test("1000 个候选目录全部存在时抛出清晰错误且不写 exclude", async () => {
  const ensureCalls: string[] = [];
  let checks = 0;
  const deps: WorktreePlacementDependencies = {
    settings: { enabled: true, addToGitExclude: true },
    pathExists() {
      checks += 1;
      return true;
    },
    async ensureGitExclude(root) {
      ensureCalls.push(root);
    },
  };
  await assert.rejects(
    handleWorktreeCreateBefore(createRequest({ slug: "busy" }), deps),
    /无法为 Worktree "busy" 找到可用目录/,
  );
  assert.equal(checks, 1000);
  assert.deepEqual(ensureCalls, []);
});

test("关闭 addToGitExclude 时不调用 ensureGitExclude，但仍改写路径", async () => {
  const { deps, ensureCalls } = dependencies({ settings: { addToGitExclude: false } });
  const result = await handleWorktreeCreateBefore(createRequest({ slug: "feature" }), deps);
  assert.equal(result?.path, join(repoRoot, WORKTREE_DIR_NAME, "feature"));
  assert.deepEqual(ensureCalls, []);
});

type FakeGitOptions = {
  gitKind?: "dir" | "file" | "missing";
  excludeContent?: string;
  infoExists?: boolean;
};

function missingError(path: string): Error & { code: string } {
  return Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
}

function createFakeGitFs(options: FakeGitOptions = {}) {
  const { gitKind = "dir", excludeContent, infoExists = true } = options;
  const gitPath = join(repoRoot, ".git");
  const infoDir = join(gitPath, "info");
  const excludePath = join(infoDir, "exclude");
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  if (gitKind === "dir") dirs.add(gitPath);
  if (gitKind === "dir" && infoExists) dirs.add(infoDir);
  if (gitKind === "file") files.set(gitPath, "gitdir: ../actual-git-dir");
  if (excludeContent !== undefined) files.set(excludePath, excludeContent);
  const createdDirs: string[] = [];
  const writes: { path: string; content: string }[] = [];
  const fsOps: GitExcludeFsOps = {
    async stat(path) {
      if (dirs.has(path)) return { isDirectory: () => true };
      if (files.has(path)) return { isDirectory: () => false };
      throw missingError(path);
    },
    async mkdir(path, mkdirOptions) {
      assert.equal(mkdirOptions.recursive, true);
      createdDirs.push(path);
      dirs.add(path);
      return path;
    },
    async readFile(path) {
      const content = files.get(path);
      if (content === undefined) throw missingError(path);
      return content;
    },
    async writeFile(path, content) {
      files.set(path, content);
      writes.push({ path, content });
    },
  };
  return { fsOps, files, dirs, createdDirs, writes, gitPath, infoDir, excludePath };
}

test("hasWorktreeExcludeEntry 识别四种写法并忽略空行与注释", () => {
  for (const entry of [".worktree", ".worktree/", "/.worktree", "/.worktree/"]) {
    assert.equal(hasWorktreeExcludeEntry(`${entry}\n`), true);
    assert.equal(hasWorktreeExcludeEntry(`node_modules\n  ${entry}  \n`), true);
  }
  assert.equal(hasWorktreeExcludeEntry("# .worktree/\n"), false);
  assert.equal(hasWorktreeExcludeEntry("\n#.worktree\n.worktree-copy\n"), false);
  assert.equal(hasWorktreeExcludeEntry(""), false);
});

test("exclude 文件为空时追加 .worktree/ 换行", async () => {
  const fake = createFakeGitFs({ excludeContent: "" });
  await ensureGitExcludeEntry(repoRoot, fake.fsOps);
  assert.deepEqual(fake.writes, [{ path: fake.excludePath, content: ".worktree/\n" }]);
});

test("exclude 文件缺失时写入 .worktree/ 换行", async () => {
  const fake = createFakeGitFs();
  await ensureGitExcludeEntry(repoRoot, fake.fsOps);
  assert.deepEqual(fake.writes, [{ path: fake.excludePath, content: ".worktree/\n" }]);
  assert.equal(fake.files.get(fake.excludePath), ".worktree/\n");
});

test("exclude 文件缺少末尾换行时先补换行再追加", async () => {
  const fake = createFakeGitFs({ excludeContent: "node_modules" });
  await ensureGitExcludeEntry(repoRoot, fake.fsOps);
  assert.equal(fake.files.get(fake.excludePath), "node_modules\n.worktree/\n");
});

test("exclude 文件已有末尾换行时直接追加", async () => {
  const fake = createFakeGitFs({ excludeContent: "node_modules\n" });
  await ensureGitExcludeEntry(repoRoot, fake.fsOps);
  assert.equal(fake.files.get(fake.excludePath), "node_modules\n.worktree/\n");
});

test("缺少 .git/info 时递归创建目录再写入 exclude", async () => {
  const fake = createFakeGitFs({ infoExists: false });
  await ensureGitExcludeEntry(repoRoot, fake.fsOps);
  assert.deepEqual(fake.createdDirs, [fake.infoDir]);
  assert.equal(fake.files.get(fake.excludePath), ".worktree/\n");
});

test("已有任一 exclude 写法时幂等且不重写", async () => {
  for (const entry of [".worktree", ".worktree/", "/.worktree", "/.worktree/"]) {
    const content = `node_modules\n${entry}\n`;
    const fake = createFakeGitFs({ excludeContent: content });
    await ensureGitExcludeEntry(repoRoot, fake.fsOps);
    assert.deepEqual(fake.writes, []);
    assert.equal(fake.files.get(fake.excludePath), content);
  }
});

test("只有注释形式的 .worktree/ 仍会追加有效条目", async () => {
  const fake = createFakeGitFs({ excludeContent: "# .worktree/\n" });
  await ensureGitExcludeEntry(repoRoot, fake.fsOps);
  assert.equal(fake.files.get(fake.excludePath), "# .worktree/\n.worktree/\n");
});

test(".git 是文件（子模块）或不存在时安全跳过", async () => {
  const submodule = createFakeGitFs({ gitKind: "file" });
  await ensureGitExcludeEntry(repoRoot, submodule.fsOps);
  assert.deepEqual(submodule.createdDirs, []);
  assert.deepEqual(submodule.writes, []);

  const missing = createFakeGitFs({ gitKind: "missing" });
  await ensureGitExcludeEntry(repoRoot, missing.fsOps);
  assert.deepEqual(missing.createdDirs, []);
  assert.deepEqual(missing.writes, []);
});

test("ensureGitExclude 的非 ENOENT 错误向上抛出", async () => {
  const failing: GitExcludeFsOps = {
    async stat() { throw Object.assign(new Error("EACCES: denied"), { code: "EACCES" }); },
    async mkdir() { assert.fail("不应创建目录"); return undefined; },
    async readFile() { assert.fail("不应读取文件"); return ""; },
    async writeFile() { assert.fail("不应写入文件"); },
  };
  await assert.rejects(ensureGitExcludeEntry(repoRoot, failing), /EACCES: denied/);

  const fake = createFakeGitFs();
  const failingWrite: GitExcludeFsOps = {
    ...fake.fsOps,
    async readFile() { throw Object.assign(new Error("EACCES: read denied"), { code: "EACCES" }); },
  };
  await assert.rejects(ensureGitExcludeEntry(repoRoot, failingWrite), /EACCES: read denied/);
});
