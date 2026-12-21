import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import { NONE_PROFILE_ID } from "./auto-profile.ts";
import type { InferredProfile } from "./match";
import type { ProfileView } from "./types";

const modelOptions = [
  "temperature", "topP", "topK", "maxTokens", "maxOutputTokens",
  "reasoningEffort", "reasoningSummary", "verbosity", "serviceTier", "fastMode",
];

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function parseOptions(raw: unknown): ProfileView["options"] {
  const options: ProfileView["options"] = [];
  if (!record(raw)) return options;
  for (const key of modelOptions) {
    const value = raw[key];
    if (text(value) || typeof value === "boolean" || Number.isFinite(value)) {
      options.push([key, String(value)]);
    }
  }
  return options;
}

export function parseProfiles(raw: unknown): ProfileView[] {
  if (!Array.isArray(raw)) return [];
  const profiles: ProfileView[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!record(item)) continue;
    const id = text(item.id);
    const name = text(item.name);
    const provider = text(item.provider);
    if (!id || !name || !provider || seen.has(id)) continue;
    seen.add(id);
    profiles.push({
      id, name, provider,
      model: text(item.model),
      modeId: text(item.modeId),
      thinkingOptionId: text(item.thinkingOptionId),
      notes: text(item.notes),
      systemPrompt: text(item.systemPrompt),
      options: parseOptions(item.options),
    });
  }
  return profiles;
}

type TaggedAgent = Pick<PluginAgentSnapshot, "metadata">;

export function hasProfileTag(agent: TaggedAgent) {
  if (text(agent.metadata?.["auto-profile.profileId"]) === NONE_PROFILE_ID) return true;
  return !!(text(agent.metadata?.["auto-profile.profileId"]) || text(agent.metadata?.["auto-profile.profileName"]));
}

export function linkedProfile(agent: TaggedAgent, profiles: readonly ProfileView[]) {
  const id = text(agent.metadata?.["auto-profile.profileId"]);
  if (id === NONE_PROFILE_ID) return undefined;
  if (id) return profiles.find(profile => profile.id === id);
  const name = text(agent.metadata?.["auto-profile.profileName"]);
  if (!name) return undefined;
  const matches = profiles.filter(profile => profile.name === name);
  return matches.length === 1 ? matches[0] : undefined;
}

export function usageProfileId(agent: TaggedAgent, profiles: readonly ProfileView[], inferred?: InferredProfile) {
  if (hasProfileTag(agent)) return linkedProfile(agent, profiles)?.id;
  return inferred?.kind === "exact" ? inferred.profileId : undefined;
}

export function profileLabel(
  agent: TaggedAgent,
  profiles: readonly ProfileView[],
  inferred?: InferredProfile,
  substituteLabel = "替补模型",
): string | null {
  if (text(agent.metadata?.["auto-profile.profileId"]) === NONE_PROFILE_ID) return null;
  if (hasProfileTag(agent)) {
    return linkedProfile(agent, profiles)?.name ?? text(agent.metadata?.["auto-profile.profileName"]) ?? null;
  }
  if (!inferred) return null;
  if (inferred.kind === "exact") return inferred.profileName;
  return inferred.substitute ? `${inferred.role} · ${substituteLabel}` : inferred.role;
}
