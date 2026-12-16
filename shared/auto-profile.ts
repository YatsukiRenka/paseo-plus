import { z } from "zod";

export const LAST_SELECTED_PROFILE_ID = "__last__" as const;
export const NONE_PROFILE_ID = "__none__" as const;
export const METADATA_DRAFT_KEY = "auto-profile.draft" as const;
export const METADATA_PROFILE_ID_KEY = "auto-profile.profileId" as const;
export const METADATA_PROFILE_NAME_KEY = "auto-profile.profileName" as const;
export const METADATA_SOURCE_KEY = "auto-profile.source" as const;

export type ProfileSource = "default" | "manual" | "builtin" | "none";

export const AgentProfileSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    provider: z.string(),
    model: z.string().nullable().optional(),
    modeId: z.string().nullable().optional(),
    thinkingOptionId: z.string().nullable().optional(),
    systemPrompt: z.string().nullable().optional(),
    options: z.record(z.string(), z.unknown()).nullable().optional(),
    notes: z.string().nullable().optional(),
  })
  .passthrough();

export type AgentProfile = z.infer<typeof AgentProfileSchema>;

export interface ProfileConfig {
  provider?: string | null;
  model?: string | null;
  modeId?: string | null;
  thinkingOptionId?: string | null;
  systemPrompt?: string | null;
}

export function parseAgentProfiles(raw: unknown): AgentProfile[] {
  return z.array(AgentProfileSchema).optional().parse(raw) ?? [];
}

export function resolveDefaultProfile(
  profiles: readonly AgentProfile[],
  defaultProfileId: string,
  lastSelectedProfileId: string | null,
): AgentProfile | null {
  const id = defaultProfileId === LAST_SELECTED_PROFILE_ID ? lastSelectedProfileId : defaultProfileId;
  return id ? profiles.find((profile) => profile.id === id) ?? null : null;
}

function nonEmpty(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function doesConfigMatchProfile(config: ProfileConfig, profile: AgentProfile): boolean {
  const fields = ["provider", "model", "modeId", "thinkingOptionId"] as const;
  return fields.every((field) => {
    const expected = profile[field];
    return !nonEmpty(expected) || config[field] === expected;
  });
}

export function matchProfileByConfig(
  profiles: readonly AgentProfile[],
  config: ProfileConfig,
): AgentProfile | null {
  const prompt = nonEmpty(config.systemPrompt) ? config.systemPrompt.trim() : null;
  if (prompt) {
    const exact = profiles.filter(
      (profile) => profile.systemPrompt?.trim() === prompt && doesConfigMatchProfile(config, profile),
    );
    if (exact.length === 1) return exact[0];

    const promptMatches = profiles.filter(
      (profile) => profile.systemPrompt?.trim() === prompt && providerModelMatch(config, profile),
    );
    return promptMatches.length === 1 ? promptMatches[0] : null;
  }

  const matches = profiles.filter(
    (profile) => !nonEmpty(profile.systemPrompt) && doesConfigMatchProfile(config, profile),
  );
  return matches.length === 1 ? matches[0] : null;
}

function providerModelMatch(config: ProfileConfig, profile: AgentProfile): boolean {
  if (config.provider !== profile.provider) return false;
  return !nonEmpty(profile.model) || config.model === profile.model;
}

export function profileSummary(profile: AgentProfile): string {
  return [profile.provider, profile.model, profile.modeId, profile.thinkingOptionId]
    .filter(nonEmpty)
    .join(" / ");
}
