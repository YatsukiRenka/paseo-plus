import { usePaseo } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { parseAgentProfiles, type AgentProfile } from "../shared/auto-profile";

type ProfilesState = { owner?: unknown; data?: AgentProfile[]; error?: Error | null };

export function useAgentProfiles() {
  const paseo = usePaseo();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ProfilesState>({});
  const subscriptionFailed = useRef(false);

  useEffect(() => {
    let active = true;
    let request = 0;
    subscriptionFailed.current = false;

    function failConfig(error: unknown) {
      if (!active) return;
      const failure = error instanceof Error ? error : new Error(String(error));
      setState(previous => previous.owner === paseo
        ? { owner: paseo, data: previous.data, error: failure }
        : { owner: paseo, error: failure });
    }

    function refresh() {
      if (!active) return;
      const current = ++request;
      void paseo.config.get().then(({ config }) => {
        if (!active || current !== request) return;
        setState({ owner: paseo, data: parseAgentProfiles(config.agentProfiles), error: null });
      }).catch((error: unknown) => {
        if (!active || current !== request) return;
        failConfig(error);
      });
    }

    function failSubscription(error: unknown) {
      if (!active || subscriptionFailed.current) return;
      subscriptionFailed.current = true;
      console.warn("Config event subscription error", error);
      refresh();
    }

    refresh();
    let observation: ReturnType<typeof paseo.observeEvents>;
    try {
      observation = paseo.observeEvents(["status.daemon_config_changed"]);
    } catch (error) {
      failSubscription(error);
      return () => { active = false; };
    }
    const unsubscribe = observation.subscribe({
      snapshot: refresh,
      update: refresh,
      error: failSubscription,
    });
    void observation.ready.catch(failSubscription);
    return () => {
      active = false;
      unsubscribe();
      void observation.release().catch((error: unknown) => console.error("Failed to release config subscription", error));
    };
  }, [paseo, attempt]);

  const owner = paseo;
  const data = state.owner === owner ? state.data : undefined;
  const error = state.owner === owner ? state.error ?? null : null;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    function recover() {
      if (subscriptionFailed.current || error) setAttempt(n => n + 1);
    }
    window.addEventListener("online", recover);
    window.addEventListener("focus", recover);
    return () => {
      window.removeEventListener("online", recover);
      window.removeEventListener("focus", recover);
    };
  }, [error]);

  function retry() {
    setState(previous => previous.owner === paseo
      ? { owner: paseo, data: previous.data }
      : { owner: paseo });
    setAttempt(n => n + 1);
  }

  return { data, error, retry };
}
