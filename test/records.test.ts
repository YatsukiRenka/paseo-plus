import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { readLaunchRecords } from "../server/records.ts";

const config = { model: "demo", modeId: "plan", thinkingOptionId: "high", systemPrompt: "  第一行\n第二行\n" };
const labels = { "paseo.parent-agent-id": "parent" };

function record(id: string) {
  return { id, provider: "example", config, labels };
}

async function fixture() {
  const base = resolve(".temp", "roles", "records");
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, "batch-"));
  const root = join(dir, "agents");
  const cwd = join(root, "normalized-cwd");
  await mkdir(cwd, { recursive: true });
  return { dir, root, cwd };
}

function save(dir: string, id: string, value: unknown = record(id)) {
  return writeFile(join(dir, `${id}.json`), JSON.stringify(value));
}

test("按批只读取指定 UUID 的一层子目录记录，保留原始提示词，限制返回字段", async () => {
  const { root, cwd } = await fixture();
  const ids = Array.from({ length: 12 }, () => randomUUID());
  for (const id of ids) await save(cwd, id, { ...record(id), config: { ...config, extra: "ignored" } });
  await save(cwd, randomUUID());
  const direct = randomUUID();
  const nested = randomUUID();
  await save(root, direct);
  await mkdir(join(cwd, "nested"));
  await save(join(cwd, "nested"), nested);
  await save(cwd, "invalid");
  assert.equal((await readLaunchRecords(root, [])).size, 0);
  const records = await readLaunchRecords(root, [...ids, direct, nested, "invalid", `../${direct}`]);
  assert.equal(records.size, ids.length);
  for (const id of ids) assert.deepEqual(records.get(id), { provider: "example", ...config });
});

test("隔离损坏、ID 不符、缺少父标记和字段类型错误的记录", async () => {
  const { root, cwd } = await fixture();
  const valid = randomUUID();
  const broken = randomUUID();
  const ids = [valid, broken];
  await save(cwd, valid, { ...record(valid), config: { systemPrompt: "only" } });
  await writeFile(join(cwd, `${broken}.json`), "{");
  for (const patch of [
    { id: randomUUID() }, { labels: undefined }, { labels: { "paseo.parent-agent-id": "  " } },
    { provider: null }, { config: null }, { config: { ...config, model: 42 } },
  ]) {
    const id = randomUUID();
    ids.push(id);
    await save(cwd, id, { ...record(id), ...patch });
  }
  const records = await readLaunchRecords(root, ids);
  assert.deepEqual([...records.keys()], [valid]);
  assert.equal(records.get(valid)?.systemPrompt, "only");
});

test("拒绝不同工作目录中的重复 UUID", async () => {
  const { root, cwd } = await fixture();
  const other = join(root, "other");
  await mkdir(other);
  const id = randomUUID();
  await save(cwd, id);
  await save(other, id);
  assert.equal((await readLaunchRecords(root, [id])).size, 0);
});

test("拒绝目录链接和硬链接", async () => {
  const { root, cwd, dir } = await fixture();
  const outside = join(dir, "other");
  await mkdir(outside);
  const ids = [randomUUID(), randomUUID()];
  for (const id of ids) await save(outside, id);
  await symlink(outside, join(root, "redirect"), "junction");
  await link(join(outside, `${ids[1]}.json`), join(cwd, `${ids[1]}.json`));
  assert.equal((await readLaunchRecords(root, ids)).size, 0);
});

test("拒绝文件符号链接", async t => {
  const { root, cwd, dir } = await fixture();
  const id = randomUUID();
  await save(dir, id);
  try {
    await symlink(join(dir, `${id}.json`), join(cwd, `${id}.json`), "file");
  } catch (error) {
    if (process.platform === "win32" && error instanceof Error && "code" in error && error.code === "EPERM") {
      return t.skip("Windows 当前用户没有创建文件符号链接的权限");
    }
    throw error;
  }
  assert.equal((await readLaunchRecords(root, [id])).size, 0);
});

test("允许恰好 1 MiB，拒绝超过 1 MiB 的有效 JSON", async () => {
  const { root, cwd } = await fixture();
  const ids = [randomUUID(), randomUUID()];
  for (const [offset, id] of ids.entries()) {
    const json = JSON.stringify(record(id));
    const padding = " ".repeat(1024 * 1024 + offset - Buffer.byteLength(json));
    await writeFile(join(cwd, `${id}.json`), json + padding);
  }
  const records = await readLaunchRecords(root, ids);
  assert.deepEqual([...records.keys()], [ids[0]]);
});

test("每批可读新建和改写的记录", async () => {
  const { root } = await fixture();
  const id = randomUUID();
  assert.equal((await readLaunchRecords(root, [id])).size, 0);
  const added = join(root, "added");
  await mkdir(added);
  await save(added, id);
  assert.equal((await readLaunchRecords(root, [id])).get(id)?.model, config.model);
  await save(added, id, { ...record(id), config: { ...config, model: "next" } });
  assert.equal((await readLaunchRecords(root, [id])).get(id)?.model, "next");
});
