/// <reference lib="dom" />
import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  getAutoProfileStateRpc,
  watchAutoProfileStateSubscription,
  type AutoProfileState,
} from "../shared/auto-profile-rpc";

type AutoProfileStateSnapshot = { owner?: unknown; data?: AutoProfileState; error: Error | null };

export function useAutoProfileState() {
  const getState = useRpc(getAutoProfileStateRpc);
  const eventVersion = useRef(0);
  const request = useRef(0);
  const [snapshot, setSnapshot] = useState<AutoProfileStateSnapshot>({ error: null });

  const refresh = useCallback(async () => {
    const owner = getState;
    const current = ++request.current;
    const version = eventVersion.current;
    try {
      const result = await getState({});
      if (current !== request.current || version !== eventVersion.current) return;
      setSnapshot({ owner, data: result, error: null });
    } catch (error) {
      if (current !== request.current || version !== eventVersion.current) return;
      const failure = error instanceof Error ? error : new Error(String(error));
      setSnapshot(previous => ({
        owner,
        data: previous.owner === owner ? previous.data : undefined,
        error: failure,
      }));
    }
  }, [getState]);

  const subscription = useSubscription(watchAutoProfileStateSubscription, {}, (next) => {
    eventVersion.current += 1;
    setSnapshot({ owner: getState, data: next, error: null });
  });

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const subscriptionError = subscription.status === "error" ? subscription.error : null;
  useEffect(() => {
    if (subscription.status === "error") console.error("auto-profile: state subscription failed", subscriptionError);
    else if (subscription.status === "closed") console.error("auto-profile: state subscription closed");
    else return;
    void refresh();
  }, [refresh, subscription.status, subscriptionError]);

  const data = snapshot.owner === getState ? snapshot.data : undefined;
  const error = snapshot.owner === getState ? snapshot.error : null;
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    function recover() {
      if (subscription.status !== "live" || error !== null) void refresh();
    }
    window.addEventListener("online", recover);
    window.addEventListener("focus", recover);
    return () => {
      window.removeEventListener("online", recover);
      window.removeEventListener("focus", recover);
    };
  }, [error, refresh, subscription.status]);

  return { data, error, retry: refresh };
}
