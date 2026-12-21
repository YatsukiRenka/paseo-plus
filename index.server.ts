import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readLaunchRecords } from "./server/records.ts";
import { readAntigravity } from "./server/usage-antigravity.ts";
import { createClaudeParser } from "./server/usage-claude.ts";
import { createCodexParser } from "./server/usage-codex.ts";
import { createUsageFiles } from "./server/usage-files.ts";
import { createUsageIndex } from "./server/usage-index.ts";
import { createPiParser } from "./server/usage-pi.ts";
import { handleAgentCreateBefore } from "./server/auto-profile-hook.ts";
import { AutoProfileStateStore } from "./server/auto-profile-store.ts";
import { handleWorktreeCreateBefore } from "./server/worktree-placement-hook.ts";
import { registerFingerprint } from "./server/fingerprint.ts";
import { inferProfilesRpc } from "./shared/infer-rpc.ts";
import { usageRpc } from "./shared/usage-rpc.ts";
import { METADATA_DRAFT_KEY, parseAgentProfiles } from "./shared/auto-profile.ts";
import {
  getAutoProfileStateRpc,
  setLastSelectedProfileRpc,
  watchAutoProfileStateSubscription,
} from "./shared/auto-profile-rpc.ts";
import { inferProfile } from "./shared/match.ts";
import { parseProfiles } from "./shared/profiles.ts";
import { autoProfileSettings, worktreePlacementSettings } from "./shared/settings.ts";

export default function contribute(server: PluginServerContext) {
  const paseoHome = process.env.PASEO_HOME ?? join(homedir(), ".paseo");
  const root = resolve(paseoHome, "agents");
  const files = createUsageFiles({
    pi: resolve(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "sessions"),
    codex: resolve(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "sessions"),
    claude: resolve(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects"),
  }, { pi: createPiParser, codex: createCodexParser, claude: createClaudeParser });
  const usage = createUsageIndex(files, readAntigravity);
  server.handle(usageRpc, async ({ agentIds }, { paseo }) => {
    const results = await usage(agentIds, cursor => paseo.agents.list({
      filter: { includeArchived: true, includeBackground: true, includeInternal: true },
      page: { limit: 200, cursor },
    }));
    return { results };
  });
  server.handle(inferProfilesRpc, async ({ agentIds }, { paseo }) => {
    const { config } = await paseo.config.get();
    const profiles = parseProfiles(config.agentProfiles);
    const records = await readLaunchRecords(root, agentIds);
    const results = agentIds.map(agentId => {
      const record = records.get(agentId);
      return { agentId, match: record ? inferProfile(record, profiles) : null };
    });
    return { results };
  });
  const settings = server.registerSettings(autoProfileSettings);
  const worktreePlacement = server.registerSettings(worktreePlacementSettings);
  const fingerprint = registerFingerprint(server, { paseoHome });
  const state = new AutoProfileStateStore(paseoHome);
  server.handle(getAutoProfileStateRpc, () => state.get());
  server.handle(setLastSelectedProfileRpc, ({ profileId }) => state.setLastSelectedProfileId(profileId));
  server.handle(watchAutoProfileStateSubscription, (_input, { push, signal }) => {
    if (signal.aborted) return;
    const stop = state.subscribe(push);
    signal.addEventListener("abort", stop, { once: true });
  });
  const removeHook = server.addHook("agent.create.before", async ({ request }, { paseo }) => {
    if (request.metadata?.[METADATA_DRAFT_KEY] !== true) return;
    const [settingsState, runtimeState, config] = await Promise.all([
      settings.read(), state.get(), paseo.config.get(),
    ]);
    if (settingsState.status !== "ready") throw new Error(settingsState.error);
    return handleAgentCreateBefore(request, {
      profiles: parseAgentProfiles(config.config.agentProfiles),
      settings: settingsState.values,
      lastSelectedProfileId: runtimeState.lastSelectedProfileId,
      setLastSelectedProfileId: (profileId) => state.setLastSelectedProfileId(profileId),
    });
  });
  const removeWorktreeHook = server.addHook("worktree.create.before", async ({ request }) => {
    const settingsState = await worktreePlacement.read();
    if (settingsState.status !== "ready") throw new Error(settingsState.error);
    return handleWorktreeCreateBefore(request, { settings: settingsState.values });
  });
  return async () => {
    removeHook();
    removeWorktreeHook();
    await fingerprint();
    await state.close();
  };
}
