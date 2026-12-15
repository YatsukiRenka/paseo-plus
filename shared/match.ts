import type { ProfileView } from "./types";

export interface LaunchRecord {
  provider: string;
  model?: string;
  modeId?: string;
  thinkingOptionId?: string;
  systemPrompt?: string;
}

export type InferredProfile =
  | { kind: "exact"; profileId: string; profileName: string }
  | { kind: "role"; role: string; substitute: boolean };

export function roleName(name: string): string {
  return name.replace(/(?:\([^()]*\)|（[^（）]*）)\s*$/, "").trim();
}

export function inferProfile(rec: LaunchRecord, profiles: readonly ProfileView[]): InferredProfile | null {
  if (!rec.systemPrompt?.trim()) return null;
  const candidates = profiles.filter(profile => profile.systemPrompt === rec.systemPrompt);
  if (!candidates.length) return null;

  const sameModel = candidates.filter(profile =>
    profile.provider === rec.provider && profile.model === rec.model
  );
  if (sameModel.length) {
    const exact = sameModel.filter(profile =>
      profile.modeId === rec.modeId && profile.thinkingOptionId === rec.thinkingOptionId
    );
    if (exact.length !== 1) return null;
    return { kind: "exact", profileId: exact[0].id, profileName: exact[0].name };
  }

  if (candidates.some(profile =>
    profile.provider === rec.provider && (rec.model === undefined || profile.model === undefined)
  )) return null;

  const role = roleName(candidates[0].name);
  if (!role || !candidates.every(profile => roleName(profile.name) === role)) return null;
  return { kind: "role", role, substitute: true };
}
