import assert from "node:assert/strict";
import test from "node:test";
import type { AgentSessionConfig } from "@getpaseo/protocol/agent-types";
import { handleAgentCreateBefore, type CreateRequest } from "../server/auto-profile-hook.ts";
import {
  LAST_SELECTED_PROFILE_ID,
  METADATA_DRAFT_KEY,
  METADATA_PROFILE_ID_KEY,
  METADATA_PROFILE_NAME_KEY,
  METADATA_SOURCE_KEY,
  NONE_PROFILE_ID,
  type AgentProfile,
} from "../shared/auto-profile.ts";
import type { AutoProfileSettings } from "../shared/settings.ts";

const lead: AgentProfile = {
  id: "lead", name: "Lead", provider: "codex", model: "gpt-5", modeId: "plan",
  thinkingOptionId: "high", systemPrompt: "Lead instructions", options: { fast: true },
};
const reviewer: AgentProfile = { ...lead, id: "reviewer", name: "Reviewer", systemPrompt: "Review instructions" };
const settings: AutoProfileSettings = { enabled: true, defaultProfileId: "lead" };

function request(overrides: Partial<CreateRequest> = {}): CreateRequest {
  return {
    config: { provider: "codex", cwd: "E:/workspace" },
    metadata: { [METADATA_DRAFT_KEY]: true },
    workspaceId: "workspace",
    ...overrides,
  };
}

type DependencyOverrides = Partial<{
  profiles: readonly AgentProfile[];
  settings: AutoProfileSettings;
  lastSelectedProfileId: string | null;
  setLastSelectedProfileId(profileId: string): Promise<unknown>;
}>;

function dependencies(overrides: DependencyOverrides = {}) {
  const remembered: string[] = [];
  return {
    profiles: [lead, reviewer] as readonly AgentProfile[],
    settings,
    lastSelectedProfileId: null as string | null,
    ...overrides,
    setLastSelectedProfileId: overrides.setLastSelectedProfileId ?? (async (profileId: string) => { remembered.push(profileId); }),
    remembered,
  };
}

test("未标记草稿的创建请求（子代理、CLI、定时任务、未标记界面请求）不注入也不记忆", async () => {
  for (const metadata of [
    { parentAgentId: "parent" },
    { source: "cli" },
    { scheduled: true },
    {},
    { [METADATA_DRAFT_KEY]: false },
  ]) {
    const deps = dependencies();
    const input = request({ metadata });
    assert.equal(await handleAgentCreateBefore(input, deps), undefined);
    assert.deepEqual(deps.remembered, []);
  }
});

test("禁用默认注入或默认配置已删除时不注入", async () => {
  assert.equal(await handleAgentCreateBefore(request(), dependencies({ settings: { ...settings, enabled: false } })), undefined);
  assert.equal(await handleAgentCreateBefore(request(), dependencies({ settings: { ...settings, defaultProfileId: "deleted" } })), undefined);
  assert.equal(await handleAgentCreateBefore(request(), dependencies({
    settings: { ...settings, defaultProfileId: LAST_SELECTED_PROFILE_ID }, lastSelectedProfileId: null,
  })), undefined);
});

test("默认注入显式或记忆配置，并写入完整模型字段与元数据", async () => {
  const explicit = dependencies();
  const input = request();
  const result = await handleAgentCreateBefore(input, explicit);
  assert.deepEqual(result?.config, {
    provider: "codex", cwd: "E:/workspace", model: "gpt-5", modeId: "plan",
    thinkingOptionId: "high", providerOptions: { fast: true }, systemPrompt: "Lead instructions",
  });
  assert.equal(result?.metadata?.[METADATA_PROFILE_ID_KEY], "lead");
  assert.equal(result?.metadata?.[METADATA_PROFILE_NAME_KEY], "Lead");
  assert.equal(result?.metadata?.[METADATA_SOURCE_KEY], "default");
  assert.deepEqual(explicit.remembered, []);

  const remembered = dependencies({
    settings: { ...settings, defaultProfileId: LAST_SELECTED_PROFILE_ID }, lastSelectedProfileId: "lead",
  });
  const rememberedResult = await handleAgentCreateBefore(request(), remembered);
  assert.deepEqual(rememberedResult?.config, result?.config);
  assert.equal(rememberedResult?.metadata?.[METADATA_PROFILE_ID_KEY], "lead");
  assert.deepEqual(remembered.remembered, []);
});

test("禁用默认注入时仍应用显式手动选择并记忆", async () => {
  const deps = dependencies({ settings: { ...settings, enabled: false } });
  const input = request({
    config: {
      provider: lead.provider, cwd: "E:/workspace", model: lead.model!,
      modeId: lead.modeId!, thinkingOptionId: lead.thinkingOptionId!,
    },
    metadata: {
      [METADATA_DRAFT_KEY]: true, [METADATA_PROFILE_ID_KEY]: "lead", [METADATA_SOURCE_KEY]: "manual",
    },
  });
  const result = await handleAgentCreateBefore(input, deps);
  assert.equal(result?.config.systemPrompt, "Lead instructions");
  assert.equal(result?.metadata?.[METADATA_PROFILE_ID_KEY], "lead");
  assert.equal(result?.metadata?.[METADATA_SOURCE_KEY], "manual");
  assert.deepEqual(deps.remembered, ["lead"]);
});

test("跨提供商快速提交时重置旧模型、模式、思考与提供商选项", async () => {
  const input = request({
    config: {
      provider: "claude", cwd: "E:/workspace", model: "old-model", modeId: "old-mode",
      thinkingOptionId: "old-thinking", providerOptions: { oldProviderOnly: true, fast: false },
    },
  });
  const result = await handleAgentCreateBefore(input, dependencies());
  assert.deepEqual(result?.config, {
    provider: lead.provider, cwd: input.config.cwd, model: lead.model,
    modeId: lead.modeId, thinkingOptionId: lead.thinkingOptionId,
    providerOptions: lead.options, systemPrompt: lead.systemPrompt,
  });
  assert.equal(result?.metadata?.[METADATA_PROFILE_ID_KEY], "lead");
});

test("新配置没有选项时清空旧提供商的模型字段", async () => {
  for (const options of [undefined, null, {}]) {
    const profile: AgentProfile = { id: "minimal", name: "Minimal", provider: "codex", options };
    const input = request({
      config: {
        provider: "claude", cwd: "E:/workspace", model: "old-model", modeId: "old-mode",
        thinkingOptionId: "old-thinking", providerOptions: { oldProviderOnly: true },
      },
    });
    const result = await handleAgentCreateBefore(input, dependencies({
      profiles: [profile], settings: { ...settings, defaultProfileId: profile.id },
    }));
    assert.deepEqual(result?.config, {
      provider: "codex", cwd: "E:/workspace", model: undefined, modeId: undefined,
      thinkingOptionId: undefined, providerOptions: undefined,
    });
  }
});

test("同提供商默认注入保留并合并已有提供商选项", async () => {
  const input = request({
    config: {
      provider: "codex", cwd: "E:/workspace", model: "old-model",
      providerOptions: { other: true, fast: false },
    },
  });
  const result = await handleAgentCreateBefore(input, dependencies());
  assert.equal(result?.config.model, lead.model);
  assert.deepEqual(result?.config.providerOptions, { other: true, fast: true });
});

test("已删除配置或配置分歧时写入无配置标记且不改请求", async () => {
  for (const source of ["manual", "default"]) {
    for (const enabled of [true, false]) {
      const deps = dependencies({ settings: { ...settings, enabled } });
      const input = request({
        metadata: {
          [METADATA_DRAFT_KEY]: true, [METADATA_PROFILE_ID_KEY]: "deleted",
          [METADATA_PROFILE_NAME_KEY]: "Deleted", [METADATA_SOURCE_KEY]: source,
        },
      });
      const result = await handleAgentCreateBefore(input, deps);
      assert.equal(result?.config, input.config);
      assert.equal(result?.metadata?.[METADATA_PROFILE_ID_KEY], NONE_PROFILE_ID);
      assert.equal(result?.metadata?.[METADATA_PROFILE_NAME_KEY], null);
      assert.equal(result?.metadata?.[METADATA_SOURCE_KEY], "none");
      assert.deepEqual(deps.remembered, []);
    }
  }

  for (const source of ["manual", "default"]) {
    const deps = dependencies();
    const input = request({
      config: { provider: "claude", cwd: "E:/workspace" },
      metadata: { [METADATA_DRAFT_KEY]: true, [METADATA_PROFILE_ID_KEY]: "lead", [METADATA_SOURCE_KEY]: source },
    });
    const result = await handleAgentCreateBefore(input, deps);
    assert.equal(result?.config, input.config);
    assert.equal(result?.metadata?.[METADATA_PROFILE_ID_KEY], NONE_PROFILE_ID);
    assert.equal(result?.metadata?.[METADATA_PROFILE_NAME_KEY], null);
    assert.equal(result?.metadata?.[METADATA_SOURCE_KEY], "none");
    assert.deepEqual(deps.remembered, []);
  }
});

test("清除模式或思考设置后配置失效并写入无配置标记", async () => {
  for (const field of ["modeId", "thinkingOptionId"] as const) {
    const deps = dependencies();
    const config: AgentSessionConfig = {
      provider: lead.provider, cwd: "E:/workspace", model: lead.model!,
      modeId: lead.modeId!, thinkingOptionId: lead.thinkingOptionId!, [field]: undefined,
    };
    const input = request({
      config,
      metadata: { [METADATA_DRAFT_KEY]: true, [METADATA_PROFILE_ID_KEY]: lead.id, [METADATA_SOURCE_KEY]: "default" },
    });
    const result = await handleAgentCreateBefore(input, deps);
    assert.equal(result?.config, config);
    assert.equal(result?.metadata?.[METADATA_PROFILE_ID_KEY], NONE_PROFILE_ID);
    assert.equal(result?.metadata?.[METADATA_PROFILE_NAME_KEY], null);
    assert.equal(result?.metadata?.[METADATA_SOURCE_KEY], "none");
    assert.deepEqual(deps.remembered, []);
  }
});

test("显式无配置选择与非字符串配置 ID 不改写请求", async () => {
  assert.equal(await handleAgentCreateBefore(request({
    metadata: { [METADATA_DRAFT_KEY]: true, [METADATA_PROFILE_ID_KEY]: NONE_PROFILE_ID },
  }), dependencies()), undefined);
  assert.equal(await handleAgentCreateBefore(request({
    metadata: { [METADATA_DRAFT_KEY]: true, [METADATA_PROFILE_ID_KEY]: 42 },
  }), dependencies()), undefined);
});

test("内置提示词匹配配置文件时只记录选择不覆盖提示词", async () => {
  const deps = dependencies();
  const input = request({
    config: {
      provider: "codex", cwd: "E:/workspace", model: "gpt-5", modeId: "plan",
      thinkingOptionId: "high", systemPrompt: "Review instructions",
    },
  });
  const result = await handleAgentCreateBefore(input, deps);
  assert.equal(result?.config, input.config);
  assert.equal(result?.metadata?.[METADATA_PROFILE_ID_KEY], "reviewer");
  assert.equal(result?.metadata?.[METADATA_PROFILE_NAME_KEY], "Reviewer");
  assert.equal(result?.metadata?.[METADATA_SOURCE_KEY], "builtin");
  assert.deepEqual(deps.remembered, ["reviewer"]);

  const modeChanged = dependencies();
  const changed = await handleAgentCreateBefore(request({
    config: {
      provider: "codex", cwd: "E:/workspace", model: "gpt-5", modeId: "build",
      thinkingOptionId: "low", systemPrompt: "Lead instructions",
    },
  }), modeChanged);
  assert.equal(changed?.metadata?.[METADATA_PROFILE_ID_KEY], "lead");
  assert.deepEqual(modeChanged.remembered, ["lead"]);
});

test("未匹配提示词不学习，旧标签写入无配置标记，显式无配置保持请求", async () => {
  const noDeps = dependencies();
  const unmatched = request({
    config: { provider: "codex", cwd: "E:/workspace", systemPrompt: "user prompt" },
  });
  assert.equal(await handleAgentCreateBefore(unmatched, noDeps), undefined);
  assert.deepEqual(noDeps.remembered, []);

  const explicitNone = request({
    config: { provider: "codex", cwd: "E:/workspace", systemPrompt: "custom instructions" },
    metadata: { [METADATA_DRAFT_KEY]: true, [METADATA_PROFILE_ID_KEY]: NONE_PROFILE_ID },
  });
  assert.equal(await handleAgentCreateBefore(explicitNone, dependencies()), undefined);

  for (const source of ["manual", "default", "builtin"]) {
    const deps = dependencies();
    const input = request({
      config: {
        provider: lead.provider, cwd: "E:/workspace", systemPrompt: "custom instructions",
        providerOptions: { custom: true },
      },
      metadata: {
        [METADATA_DRAFT_KEY]: true, [METADATA_PROFILE_ID_KEY]: lead.id,
        [METADATA_PROFILE_NAME_KEY]: lead.name, [METADATA_SOURCE_KEY]: source,
      },
    });
    const result = await handleAgentCreateBefore(input, deps);
    assert.equal(result?.config, input.config);
    assert.equal(result?.metadata?.[METADATA_PROFILE_ID_KEY], NONE_PROFILE_ID);
    assert.equal(result?.metadata?.[METADATA_PROFILE_NAME_KEY], null);
    assert.equal(result?.metadata?.[METADATA_SOURCE_KEY], "none");
    assert.deepEqual(deps.remembered, []);
  }
});

test("记忆内置选择时的持久化错误向上抛出", async () => {
  const deps = dependencies({
    setLastSelectedProfileId: async () => { throw new Error("disk full"); },
  });
  await assert.rejects(handleAgentCreateBefore(request({
    config: {
      provider: "codex", cwd: "E:/workspace", model: "gpt-5", modeId: "plan",
      thinkingOptionId: "high", systemPrompt: "Lead instructions",
    },
  }), deps), /disk full/);
});
