import { defineTranslations, type useTranslation } from "@getpaseo/plugin/client";
import { resources } from "./translations-data";

export { isZhLocale } from "./translations-data";

export const messages = defineTranslations({ resources });

export type MessageKey = Parameters<typeof messages.message>[0];
export type Translate = ReturnType<typeof useTranslation<typeof resources.en>>["t"];

// Keywords are strings in Paseo, so keep both languages searchable.
const baseKeywords = {
  openSettings: ["paseo-plus", "auto-profile", "worktree", ".worktree", "profile", "settings"],
  openFingerprint: ["fingerprint", "lmfpd", "dubias"],
};

function bilingual(...values: string[]): string[] {
  return [...new Set(values)];
}

export const commandKeywords = {
  openSettings: bilingual(
    ...baseKeywords.openSettings,
    ...Object.values(resources).flatMap(({ index }) => [
      index.command.keywordAutoProfile,
      index.command.keywordProfile,
      index.command.keywordCollapse,
      index.command.keywordSettings,
    ]),
  ),
  openFingerprint: bilingual(
    ...baseKeywords.openFingerprint,
    ...Object.values(resources).flatMap(({ index }) => [
      index.command.keywordFingerprint,
      index.command.keywordModelDetection,
      index.command.keywordDowngrade,
      index.command.keywordSubstitution,
    ]),
  ),
};
