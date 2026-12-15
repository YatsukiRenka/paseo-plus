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
import { inferProfilesRpc } from "./shared/infer-rpc.ts";
import { usageRpc } from "./shared/usage-rpc.ts";
import { inferProfile } from "./shared/match.ts";
import { parseProfiles } from "./shared/profiles.ts";

export default function contribute(server: PluginServerContext) {
  const root = resolve(process.env.PASEO_HOME ?? join(homedir(), ".paseo"), "agents");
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
  return () => {};
}
