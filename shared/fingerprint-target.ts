import type { Api, ChallengeLanguage } from "./fingerprint-schema.ts";

export type KeySource =
  | { kind: "paseo"; provider: string; model: string }
  | { kind: "profile"; profileId: string }
  | { kind: "preset"; presetId: string }
  | { kind: "external"; baseUrl: string; model: string };

export type ParsedTargetKey =
  | { kind: "paseo"; provider: string; model: string }
  | { kind: "profile"; profileId: string }
  | { kind: "preset"; presetId: string }
  | { kind: "external"; endpoint: string; model: string };

export function normalizeEndpoint(baseUrl: string): string {
  const url = new URL(baseUrl.trim());
  const origin = url.origin;
  return `${origin}${url.pathname}`.replace(/\/+$/, "");
}

export function targetKey(t: KeySource): string {
  switch (t.kind) {
    case "paseo":
      return `paseo:${t.provider}/${t.model}`;
    case "profile":
      return `profile:${t.profileId}`;
    case "preset":
      return `preset:${t.presetId}`;
    case "external":
      return `external:${normalizeEndpoint(t.baseUrl)}|${t.model}`;
  }
}

export function parseTargetKey(key: string): ParsedTargetKey | null {
  if (!key) return null;
  if (key.startsWith("paseo:")) {
    const rest = key.slice("paseo:".length);
    const slash = rest.indexOf("/");
    if (slash <= 0 || slash === rest.length - 1) return null;
    const provider = rest.slice(0, slash);
    const model = rest.slice(slash + 1);
    if (!provider || !model) return null;
    return { kind: "paseo", provider, model };
  }
  if (key.startsWith("profile:")) {
    const profileId = key.slice("profile:".length);
    return profileId ? { kind: "profile", profileId } : null;
  }
  if (key.startsWith("preset:")) {
    const presetId = key.slice("preset:".length);
    return presetId ? { kind: "preset", presetId } : null;
  }
  if (key.startsWith("external:")) {
    const rest = key.slice("external:".length);
    const bar = rest.lastIndexOf("|");
    if (bar <= 0 || bar === rest.length - 1) return null;
    const endpoint = rest.slice(0, bar);
    const model = rest.slice(bar + 1);
    if (!endpoint || !model) return null;
    return { kind: "external", endpoint, model };
  }
  return null;
}

export function pickLowThinking(options: readonly { id: string }[]): string | null {
  const low = options.find((option) => option.id.toLowerCase() === "low");
  if (low) return low.id;
  const minimal = options.find((option) => option.id.toLowerCase() === "minimal");
  return minimal ? minimal.id : null;
}

export function inferApi(baseUrl: string, model: string): Api | null {
  void model;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }
  const path = url.pathname.replace(/\/+$/, "");
  if (path.endsWith("/responses")) return "responses";
  if (path.endsWith("/chat/completions")) return "chat_completions";
  if (path.endsWith("/messages")) return "messages";
  if (
    path.includes(":generateContent") ||
    path.includes(":streamGenerateContent") ||
    url.hostname === "generativelanguage.googleapis.com"
  ) {
    return "gemini";
  }
  if (url.hostname === "api.anthropic.com") return "messages";
  if (url.hostname === "api.openai.com") return "responses";
  return null;
}

export function probeOrder(baseUrl: string, model: string): Api[] {
  const normalizedModel = model.trim().toLowerCase();
  const normalizedUrl = baseUrl.toLowerCase();
  if (normalizedModel.startsWith("claude") || normalizedUrl.includes("anthropic")) {
    return ["messages", "chat_completions", "responses", "gemini"];
  }
  if (normalizedModel.startsWith("gemini") || normalizedUrl.includes("generativelanguage")) {
    return ["gemini", "chat_completions", "responses", "messages"];
  }
  return ["chat_completions", "responses", "messages", "gemini"];
}

export function detectChallengeLanguage(prompt: string): ChallengeLanguage {
  if (!prompt.trim()) return "unknown";
  if (/[\uac00-\ud7af]/.test(prompt)) return "ko";
  if (/[\u3040-\u30ff]/.test(prompt)) return "ja";
  if (/[\u4e00-\u9fff]/.test(prompt)) return "zh";
  const lower = prompt.toLowerCase();
  if (/[éèêàçùôîûœ]/.test(lower) || lower.includes("entiers")) return "fr";
  if (/[a-z]/i.test(prompt)) return "en";
  return "unknown";
}

export function filterTargets<T extends { searchText: string }>(
  items: readonly T[],
  query: string,
): T[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...items];
  return items.filter((item) => item.searchText.toLowerCase().includes(normalized));
}
