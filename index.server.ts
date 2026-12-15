import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readLaunchRecords } from "./server/records.ts";
import { inferProfilesRpc } from "./shared/infer-rpc.ts";
import { inferProfile } from "./shared/match.ts";
import { parseProfiles } from "./shared/profiles.ts";

export default function contribute(server: PluginServerContext) {
  const root = resolve(process.env.PASEO_HOME ?? join(homedir(), ".paseo"), "agents");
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
