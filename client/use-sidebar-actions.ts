import { getPaseoClient, useSettings } from "@getpaseo/plugin/client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { pinSettings } from "../shared/pin-settings";
import { sessionKey, togglePin } from "../shared/pins";
import type { PluginAgentSnapshot } from "../shared/types";
import type { HostSummary } from "../shared/visibility";
import { archiveTargets } from "./archive-target";

export function usePins() {
  const settings = useSettings(pinSettings);
  const roots = settings.status === "ready" ? settings.values.roots : undefined;
  const pins = useMemo(() => new Set(roots), [roots]);
  const error = settings.status === "error" || settings.status === "invalid" ? settings.error : settings.saveError;
  const canSave = settings.status === "ready" && !settings.saving;
  function toggle(agent: PluginAgentSnapshot) {
    if (!canSave) return;
    void settings.save({ roots: togglePin(pins, sessionKey(agent)) }, settings.revision);
  }
  return { pins, error, canSave, toggle };
}

type Target = { agent: PluginAgentSnapshot; host: string };

export function useArchive(hosts: readonly HostSummary[], agents: readonly PluginAgentSnapshot[]) {
  const resolve = useMemo(() => archiveTargets(hosts, agents), [hosts, agents]);
  const [target, setTarget] = useState<Target | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const latest = useRef({ resolve, target });
  const valid = target && resolve(target.agent)?.host === target.host;

  useLayoutEffect(() => {
    latest.current = { resolve, target };
    if (target && !valid && !submitting.current) {
      setTarget(null);
      setError("主机或会话状态已变化，已取消归档。");
    }
  }, [target, valid, resolve]);

  function request(agent: PluginAgentSnapshot) {
    const current = resolve(agent);
    if (!current || target || submitting.current) return;
    setError("");
    setTarget(current);
  }

  async function confirm() {
    if (!target || target !== latest.current.target || submitting.current) return;
    const current = latest.current.resolve(target.agent);
    if (!current || current.host !== target.host) return;
    const { agent } = current;
    submitting.current = true;
    setSaving(true);
    try {
      await getPaseoClient(agent.hostId).agents.ref(agent.id).archive();
    } catch (reason) {
      if (!(reason instanceof Error)) throw reason;
      setError(`归档「${agent.title || agent.id}」失败：${reason.message}`);
    } finally {
      submitting.current = false;
      setSaving(false);
      setTarget(null);
    }
  }

  return {
    target, error, saving, request, confirm,
    canArchive: (agent: PluginAgentSnapshot) => !target && !!resolve(agent),
    cancel() { if (!submitting.current) setTarget(null); },
  };
}
