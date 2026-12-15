import type { PluginAgentSnapshot, PluginWorkspaceSnapshot } from "@getpaseo/plugin";

export type { PluginAgentSnapshot, PluginWorkspaceSnapshot };

export type StatusKey = "running" | "attention" | "idle" | "error" | "closed" | "initializing";

export interface TeamFilter {
  query: string;
  status: StatusKey | "all";
  showBackground: boolean;
}

export type TreeNode =
  | { kind: "project"; id: string; label: string; children: TreeNode[] }
  | { kind: "workspace"; ws: PluginWorkspaceSnapshot; depth: number; children: TreeNode[] }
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
