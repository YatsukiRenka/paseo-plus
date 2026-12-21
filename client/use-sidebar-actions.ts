import { getPaseoClient, useSettings, useTranslation } from "@getpaseo/plugin/client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { pinSettings } from "../shared/pin-settings";
import { sessionKey, togglePin } from "../shared/pins";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot } from "../shared/types";
import type { HostSummary } from "../shared/visibility";
import { messages } from "./translations";
import {
  archiveTargets, canFollowUpArchiveWorkspace, workspaceArchiveTargets,
  type ArchiveTarget, type AgentArchiveTarget, type WorkspaceArchiveTarget,
} from "./archive-target";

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

type ResolveAgent = (target: PluginAgentSnapshot) => AgentArchiveTarget | null;
type ResolveWorkspace = (target: PluginWorkspaceSnapshot) => WorkspaceArchiveTarget | null;
type CheckFollowUp = (targetWorkspace: PluginWorkspaceSnapshot, archivedAgentId: string) => PluginWorkspaceSnapshot | null;

function isTargetValid(target: ArchiveTarget, resolveAgent: ResolveAgent, resolveWorkspace: ResolveWorkspace) {
  if (target.kind === "workspace") {
    const current = resolveWorkspace(target.workspace);
    return !!current && current.host === target.host && current.sessionCount === target.sessionCount;
  }
  const current = resolveAgent(target.agent);
  return !!current && current.host === target.host && current.workspace?.id === target.workspace?.id;
}

export function useArchive(
  hosts: readonly HostSummary[],
  workspaces: readonly PluginWorkspaceSnapshot[],
  agents: readonly PluginAgentSnapshot[],
  activityReady?: ReadonlySet<string>,
) {
  const { t } = useTranslation(messages);
  const resolveAgent = useMemo(
    () => archiveTargets(hosts, agents, workspaces, activityReady),
    [hosts, agents, workspaces, activityReady],
  );
  const resolveWorkspace = useMemo(
    () => workspaceArchiveTargets(hosts, workspaces, agents, activityReady),
    [hosts, workspaces, agents, activityReady],
  );
  const checkFollowUp = useMemo<CheckFollowUp>(
    () => (targetWorkspace, archivedAgentId) =>
      canFollowUpArchiveWorkspace(hosts, workspaces, agents, targetWorkspace, archivedAgentId, activityReady),
    [hosts, workspaces, agents, activityReady],
  );
  const [target, setTarget] = useState<ArchiveTarget | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const latest = useRef({ resolveAgent, resolveWorkspace, checkFollowUp, target });
  const valid = !!target && isTargetValid(target, resolveAgent, resolveWorkspace);

  useLayoutEffect(() => {
    latest.current = { resolveAgent, resolveWorkspace, checkFollowUp, target };
    if (target && !valid && !submitting.current) {
      setTarget(null);
      setError(t("sidebar.archive.stateChanged"));
    }
  }, [target, valid, resolveAgent, resolveWorkspace, checkFollowUp]);

  function request(agent: PluginAgentSnapshot) {
    const current = resolveAgent(agent);
    if (!current || target || submitting.current) return;
    setError("");
    setTarget(current);
  }

  function requestWorkspace(ws: PluginWorkspaceSnapshot) {
    const current = resolveWorkspace(ws);
    if (!current || target || submitting.current) return;
    setError("");
    setTarget(current);
  }

  async function confirm() {
    if (!target || target !== latest.current.target || submitting.current) return;
    const active: ArchiveTarget = target;
    submitting.current = true;
    setSaving(true);
    try {
      if (active.kind === "workspace") {
        const current = latest.current.resolveWorkspace(active.workspace);
        if (!current || current.host !== active.host) return;
        const ws = current.workspace;
        const res = await getPaseoClient(ws.hostId).workspaces.ref(ws.id).archive();
        if (res?.error) throw new Error(res.error);
      } else {
        const current = latest.current.resolveAgent(active.agent);
        if (!current || current.host !== active.host) return;
        const { agent } = current;
        await getPaseoClient(agent.hostId).agents.ref(agent.id).archive();
        if (active.workspace) {
          const ws = latest.current.checkFollowUp(active.workspace, agent.id);
          if (!ws) {
            setError(t("sidebar.archive.workspaceChanged"));
          } else {
            const res = await getPaseoClient(agent.hostId).workspaces.ref(ws.id).archive();
            if (res?.error) throw new Error(res.error);
          }
        }
      }
    } catch (reason) {
      if (!(reason instanceof Error)) throw reason;
      if (active.kind === "workspace") {
        const ws = active.workspace;
        setError(t("sidebar.archive.workspaceFailed", { name: ws.title || ws.name || ws.id, message: reason.message }));
      } else {
        const { agent } = active;
        setError(t("sidebar.archive.sessionFailed", { name: agent.title || agent.id, message: reason.message }));
      }
    } finally {
      submitting.current = false;
      setSaving(false);
      setTarget(null);
    }
  }

  return {
    target, error, saving, request, requestWorkspace, confirm,
    canArchive: (agent: PluginAgentSnapshot) => !target && !!resolveAgent(agent),
    canArchiveWorkspace: (ws: PluginWorkspaceSnapshot) => !target && !!resolveWorkspace(ws),
    cancel() { if (!submitting.current) setTarget(null); },
  };
}
