import { sessionKey } from "../shared/pins.ts";
import type { PluginAgentSnapshot } from "../shared/types.ts";
import { agentParentId, type HostSummary } from "../shared/visibility.ts";

/** Include hidden helpers and cross-project children, independent of disclosure state. */
export function archiveTargets(hosts: readonly HostSummary[], agents: readonly PluginAgentSnapshot[]) {
  const byKey = new Map(agents.map(agent => [sessionKey(agent), agent]));
  const online = new Map(hosts.filter(host => host.status === "online").map(host => [host.serverId, host.label]));
  const busy = new Set<string>();
  for (const agent of agents) {
    if (agent.status !== "running" && agent.status !== "initializing" && !agent.activity &&
        agent.attentionReason !== "permission" && !agent.backgroundWork.count) continue;
    let current: PluginAgentSnapshot | undefined = agent;
    while (current && !busy.has(sessionKey(current))) {
      busy.add(sessionKey(current));
      const id = agentParentId(current);
      current = id ? byKey.get(sessionKey({ hostId: agent.hostId, id })) : undefined;
    }
  }

  return (target: PluginAgentSnapshot) => {
    const key = sessionKey(target);
    const current = byKey.get(key);
    const host = online.get(target.hostId);
    if (host === undefined || !current || current.background || current.createdAt !== target.createdAt ||
        current.title !== target.title || busy.has(key)) return null;
    return { agent: current, host };
  };
}
