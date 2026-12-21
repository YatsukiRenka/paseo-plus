import type { BankEntry, Verdict, VerdictCode, VerdictReason } from "./fingerprint-schema.ts";

export const MIN_PROBABILITY = 0.5;

export const VERDICT_LABELS: Record<VerdictCode, string> = {
  match: "一致",
  same_family_downgrade: "同家族疑似降级",
  cross_family_substitution: "跨家族疑似替换",
  out_of_bank: "库外模型",
  insufficient_evidence: "证据不足",
  not_model: "非模型输出",
};

export const FINGERPRINT_DISCLAIMER =
  "结果是 Dubias 参考库内的闭集统计排序，不是模型身份的密码学证明；库外模型无法识别。";

export interface AnalysisResultLike extends BankEntry {
  score?: number;
  probability?: number | null;
}

export interface AnalysisLike {
  decision: "scored" | "partial" | "unscorable" | "not_model";
  prediction: string;
  prediction_name?: string;
  family_prediction?: string | null;
  family_prediction_name?: string;
  results: readonly AnalysisResultLike[];
  probability: number | null;
  probability_status?: "unavailable" | "reference_calibrated";
  used_outputs?: number;
  diagnostics?: readonly unknown[];
  sequence?: unknown;
  evidence?: { label: string; reason: string; method: string };
}

export function normalizeModelName(raw: string): string {
  let name = raw.toLowerCase().trim();
  const slash = name.lastIndexOf("/");
  if (slash !== -1) name = name.slice(slash + 1);
  name = name.replace(/^(global|us|eu|ap|cn|sg):/, "");
  name = name.replace(/:[a-z0-9._-]+$/, "");
  name = name.replace(/\([^)]*\)/g, "");
  name = name
    .replace(/[._\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return name;
}

function stripModelSuffix(name: string): string {
  let current = name;
  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of [
      /-20\d{2}-?\d{2}-?\d{2}$/,
      /-\d{4}$/,
      /-(?:sg|us|eu|cn|global|latest|basic)$/,
    ]) {
      const next = current.replace(pattern, "");
      if (next !== current && next.length > 0) {
        current = next;
        changed = true;
      }
    }
  }
  return current;
}

export function modelsMatch(a: string, b: string): boolean {
  const left = normalizeModelName(a);
  const right = normalizeModelName(b);
  if (left === right) return true;
  return stripModelSuffix(left) === stripModelSuffix(right);
}

export function findClaimedInBank(
  candidates: readonly string[],
  results: readonly BankEntry[],
): BankEntry | null {
  for (const candidate of candidates) {
    if (!candidate.trim()) continue;
    const match = results.find((entry) => modelsMatch(candidate, entry.model));
    if (match) return match;
  }
  return null;
}

function verdict(
  code: VerdictCode,
  reason: VerdictReason,
  claimed: string,
  claimedEntry: BankEntry | null,
  top: (BankEntry & { probability: number | null }) | null,
  responseModels: readonly string[],
  responseModelMismatch: boolean,
): Verdict {
  return {
    code,
    reason,
    claimed,
    claimedEntry,
    top,
    responseModels: [...responseModels],
    responseModelMismatch,
  };
}

export function evaluateVerdict(input: {
  candidates: readonly string[];
  analysis: AnalysisLike;
  responseModels?: readonly string[];
}): Verdict {
  const { candidates, analysis } = input;
  const responseModels = input.responseModels ?? [];
  const result = analysis.results[0] ?? null;
  const top = result
    ? {
        model: result.model,
        display_name: result.display_name,
        family: result.family,
        family_name: result.family_name,
        probability: result.probability ?? null,
      }
    : null;
  const responseModelMismatch =
    responseModels.length > 0 &&
    !responseModels.some((responseModel) =>
      candidates.some((candidate) => modelsMatch(candidate, responseModel)),
    );
  const claimedEntry = findClaimedInBank(candidates, analysis.results);
  const claimed = claimedEntry?.model ?? candidates[0] ?? "";
  const make = (code: VerdictCode, reason: VerdictReason) =>
    verdict(
      code,
      reason,
      claimed,
      claimedEntry,
      top,
      responseModels,
      responseModelMismatch,
    );

  if (analysis.decision === "not_model") return make("not_model", "non_model_sequence");
  if (analysis.decision === "unscorable" || analysis.results.length === 0) {
    return make("insufficient_evidence", "unscorable");
  }
  if (claimedEntry === null) return make("out_of_bank", "claimed_not_in_bank");
  if (analysis.decision === "partial") return make("insufficient_evidence", "partial_ranking");
  if (analysis.probability === null) return make("insufficient_evidence", "uncalibrated");
  if (analysis.probability < MIN_PROBABILITY) {
    return make("insufficient_evidence", "low_probability");
  }
  if (claimedEntry.model === analysis.prediction) {
    return make("match", "top_matches_claimed");
  }
  const claimedFamily = claimedEntry.family.trim().toLowerCase();
  const predictedFamily = (analysis.family_prediction ?? "").trim().toLowerCase();
  if (claimedFamily.length > 0 && predictedFamily.length > 0 && claimedFamily === predictedFamily) {
    return make("same_family_downgrade", "same_family_other_model");
  }
  return make("cross_family_substitution", "cross_family");
}

export function isAlertVerdict(code: VerdictCode, enabled: readonly VerdictCode[]): boolean {
  return enabled.includes(code);
}
