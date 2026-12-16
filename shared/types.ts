import type { PluginAgentSnapshot as AgentSnapshot, PluginWorkspaceSnapshot } from "@getpaseo/plugin";

export type { PluginWorkspaceSnapshot };
export type DirectoryActivity = "permission" | "waiting";
export type PluginAgentSnapshot = AgentSnapshot & { readonly activity?: DirectoryActivity };

export type StatusKey = "running" | "waiting" | "attention" | "idle" | "error" | "closed" | "initializing";
export type StatusMark = StatusKey | "permission";

export interface TeamFilter {
  query: string;
  status: StatusKey | "all";
  showBackground: boolean;
}

export type TreeNode =
  | { kind: "host"; id: string; label: string; status?: string; children: TreeNode[] }
  | { kind: "project"; id: string; hostId?: string; label: string; children: TreeNode[] }
  | { kind: "workspace"; ws: PluginWorkspaceSnapshot; depth: number; hidden?: boolean; children: TreeNode[] }
  | {
      kind: "agent";
      agent: PluginAgentSnapshot;
      profileLabel: string | null;
      contextOnly?: boolean;
      children: TreeNode[];
    };

export interface ProfileView {
  id: string;
  name: string;
  provider: string;
  model?: string;
  modeId?: string;
  thinkingOptionId?: string;
  notes?: string;
  systemPrompt?: string;
  options: [string, string][];
}
