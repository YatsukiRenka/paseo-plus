import { usePaseo } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { parseProfiles } from "../shared/profiles";
import type { ProfileView } from "../shared/types";

export function useProfiles() {
  const paseo = usePaseo();
  const [attempt, setAttempt] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ data?: ProfileView[]; error?: string }>({});

  useEffect(() => {
    let active = true;
    let request = 0;
    const observation = paseo.observeEvents(["status.daemon_config_changed"]);

    function fail(error: unknown) {
      if (!active) return;
      request++;
      setResult({ error: error instanceof Error ? error.message : String(error) });
    }

    function refresh() {
      if (!active) return;
      setRevision(n => n + 1);
      const current = ++request;
      void paseo.config.get().then(({ config }) => {
        if (active && current === request) setResult({ data: parseProfiles(config.agentProfiles) });
      }, error => {
        if (current === request) fail(error);
      });
    }

    const unsubscribe = observation.subscribe({ snapshot: refresh, update: refresh, error: fail });
    void observation.ready.catch(fail);
    return () => {
      active = false;
      unsubscribe();
      void observation.release().catch((error: unknown) => console.error("Failed to release config subscription", error));
    };
  }, [paseo, attempt]);

  function retry() {
    setResult({});
    setAttempt(n => n + 1);
  }

  return { ...result, retry, revision };
}
