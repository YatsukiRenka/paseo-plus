import { useRpc } from "@getpaseo/plugin/client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { MAX_BATCH } from "../shared/infer-rpc.ts";
import { usageRpc } from "../shared/usage-rpc.ts";
import type { UsageResult } from "../shared/usage.ts";

type UsageState = {
  results: ReadonlyMap<string, UsageResult>;
  loading: boolean;
  error: boolean;
};

const uuid = usageRpc.input.shape.agentIds.element;
const empty: UsageState = { results: new Map(), loading: false, error: false };

export function useUsage(hostId: string, agentIds: readonly string[], active: boolean): UsageState {
  const read = useRpc(usageRpc);
  const rpc = useRef(read);
  useLayoutEffect(() => { rpc.current = read; }, [read]);
  const key = active
    ? JSON.stringify([...new Set(agentIds)].filter(id => uuid.safeParse(id).success).sort())
    : "[]";
  const query = useMemo(() => ({ hostId, ids: JSON.parse(key) as string[] }), [hostId, key]);
  const [snapshot, setSnapshot] = useState<{ query: typeof query; state: UsageState }>();

  // Dispose the old batches in the same commit that switches the RPC host.
  useLayoutEffect(() => {
    if (!query.ids.length) return;
    let disposed = false;
    let timer = setTimeout(poll, 0);
    async function refresh() {
      const results = new Map<string, UsageResult>();
      for (let start = 0; start < query.ids.length; start += MAX_BATCH) {
        const agentIds = query.ids.slice(start, start + MAX_BATCH);
        const response = await rpc.current({ agentIds }).catch(() => {
          if (!disposed) setSnapshot({ query, state: { ...empty, error: true } });
        });
        if (disposed || !response) return;
        const batch = new Map(response.results.map(item => [item.agentId, item]));
        for (const agentId of agentIds) {
          results.set(agentId, batch.get(agentId) ?? { agentId, sessionKey: null, stats: null });
        }
      }
      setSnapshot({ query, state: { results, loading: false, error: false } });
    }
    async function poll() {
      await refresh();
      if (!disposed) timer = setTimeout(poll, 2000);
    }
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [query]);

  if (!query.ids.length) return empty;
  return snapshot?.query === query ? snapshot.state : { ...empty, loading: true };
}
