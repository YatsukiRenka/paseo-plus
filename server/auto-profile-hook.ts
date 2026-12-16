import type { PluginHookRequests } from "@getpaseo/plugin/server";
import {
  METADATA_DRAFT_KEY,
  METADATA_PROFILE_ID_KEY,
  METADATA_PROFILE_NAME_KEY,
  METADATA_SOURCE_KEY,
  NONE_PROFILE_ID,
} from "../shared/auto-profile.ts";
import {
  doesConfigMatchProfile,
  matchProfileByConfig,
  resolveDefaultProfile,
  type AgentProfile,
} from "../shared/auto-profile.ts";
import type { AutoProfileSettings } from "../shared/settings.ts";

export type CreateRequest = PluginHookRequests["agent.create.before"];

interface CreateHookDependencies {
  profiles: readonly AgentProfile[];
  settings: AutoProfileSettings;
  lastSelectedProfileId: string | null;
  setLastSelectedProfileId(profileId: string): Promise<unknown>;
}

const noneMetadata = {
  [METADATA_PROFILE_ID_KEY]: NONE_PROFILE_ID,
  [METADATA_PROFILE_NAME_KEY]: null,
  [METADATA_SOURCE_KEY]: "none",
};

export async function handleAgentCreateBefore(
  request: CreateRequest,
  dependencies: CreateHookDependencies,
): Promise<CreateRequest | undefined> {
  if (request.metadata?.[METADATA_DRAFT_KEY] !== true) return;

  if (request.config.systemPrompt?.trim()) {
    const profile = matchProfileByConfig(dependencies.profiles, request.config);
    if (!profile) {
      const selectedId = request.metadata[METADATA_PROFILE_ID_KEY];
      if (selectedId == null || selectedId === NONE_PROFILE_ID) return;
      return { ...request, metadata: { ...request.metadata, ...noneMetadata } };
    }
    await dependencies.setLastSelectedProfileId(profile.id);
    return {
      ...request,
      metadata: {
        ...request.metadata,
        [METADATA_PROFILE_ID_KEY]: profile.id,
        [METADATA_PROFILE_NAME_KEY]: profile.name,
        [METADATA_SOURCE_KEY]: "builtin",
      },
    };
  }

  const selectedId = request.metadata[METADATA_PROFILE_ID_KEY];
  if (selectedId === NONE_PROFILE_ID) return;
  const source = request.metadata[METADATA_SOURCE_KEY];
  if (selectedId !== undefined && typeof selectedId !== "string") return;

  const profile = typeof selectedId === "string"
    ? dependencies.profiles.find((candidate) => candidate.id === selectedId) ?? null
    : resolveDefaultProfile(
        dependencies.profiles,
        dependencies.settings.defaultProfileId,
        dependencies.lastSelectedProfileId,
      );
  if (!profile) {
    if (typeof selectedId !== "string") return;
    return { ...request, metadata: { ...request.metadata, ...noneMetadata } };
  }
  if (!dependencies.settings.enabled && source !== "manual") return;
  if (typeof selectedId === "string" && !doesConfigMatchProfile(request.config, profile)) {
    return { ...request, metadata: { ...request.metadata, ...noneMetadata } };
  }

  if (source === "manual") await dependencies.setLastSelectedProfileId(profile.id);
  const providerChanged = request.config.provider !== profile.provider;
  return {
    ...request,
    config: {
      ...request.config,
      provider: profile.provider,
      ...(providerChanged ? { model: undefined, modeId: undefined, thinkingOptionId: undefined, providerOptions: undefined } : {}),
      ...(profile.model?.trim() ? { model: profile.model } : {}),
      ...(profile.modeId?.trim() ? { modeId: profile.modeId } : {}),
      ...(profile.thinkingOptionId?.trim() ? { thinkingOptionId: profile.thinkingOptionId } : {}),
      ...(profile.options && Object.keys(profile.options).length > 0
        ? { providerOptions: { ...(providerChanged ? {} : request.config.providerOptions), ...profile.options } }
        : {}),
      ...(profile.systemPrompt?.trim() ? { systemPrompt: profile.systemPrompt } : {}),
    },
    metadata: {
      ...request.metadata,
      [METADATA_PROFILE_ID_KEY]: profile.id,
      [METADATA_PROFILE_NAME_KEY]: profile.name,
      [METADATA_SOURCE_KEY]: source === "manual" ? "manual" : "default",
    },
  };
}
