import { useRpc } from "@getpaseo/plugin/client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { inferProfilesRpc, MAX_BATCH } from "../shared/infer-rpc";
import type { InferredProfile } from "../shared/match";
import { hasProfileTag } from "../shared/profiles";
import type { PluginAgentSnapshot } from "../shared/types";

const uuid = inferProfilesRpc.input.shape.agentIds.element;

export function useInferredProfiles(hostId: string, agents: readonly PluginAgentSnapshot[], revision: number) {
  const infer = useRpc(inferProfilesRpc);
  const rpc = useRef(infer);
  useLayoutEffect(() => { rpc.current = infer; }, [infer]);
  const [matches, setMatches] = useState(() => new Map<string, InferredProfile>());
  const { ids, initializing } = useMemo(() => {
    const eligible = agents.filter(agent => agent.hostId === hostId && agent.parentAgentId &&
      !hasProfileTag(agent) && uuid.safeParse(agent.id).success);
    const key = (items: PluginAgentSnapshot[]) => [...new Set(items.map(agent => agent.id))].sort().join(",");
    return { ids: key(eligible), initializing: key(eligible.filter(agent => agent.status === "initializing")) };
  }, [agents, hostId]);

  useEffect(() => {
    if (!ids) {
      setMatches(new Map());
      return;
    }
    let active = true;
    async function refresh() {
      const requested = ids.split(",");
      const next = new Map<string, InferredProfile>();
      for (let start = 0; start < requested.length; start += MAX_BATCH) {
        const agentIds = requested.slice(start, start + MAX_BATCH);
        const response = await rpc.current({ agentIds }).catch(() => {
          if (active) console.warn("Profile inference request failed; keeping current labels");
        });
        if (!active || !response) return;
        for (const { agentId, match } of response.results) {
          if (match) next.set(agentId, match);
        }
      }
      setMatches(next);
    }
    const timer = setTimeout(() => void refresh(), 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [hostId, ids, initializing, revision]);

  return matches;
}
