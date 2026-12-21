import assert from "node:assert/strict";
import test from "node:test";
import {
  FINGERPRINT_DISCLAIMER,
  MIN_PROBABILITY,
  VERDICT_LABELS,
  evaluateVerdict,
  findClaimedInBank,
  isAlertVerdict,
  modelsMatch,
  normalizeModelName,
  type AnalysisLike,
} from "../shared/fingerprint-verdict.ts";
import type { BankEntry } from "../shared/fingerprint-schema.ts";

const entry = (model: string, family = "fam-a"): BankEntry => ({
  model,
  display_name: model.toUpperCase(),
  family,
  family_name: family,
});

function analysis(overrides: Partial<AnalysisLike> = {}): AnalysisLike {
  return {
    decision: "scored",
    prediction: "model-a",
    prediction_name: "Model A",
    family_prediction: "fam-a",
    family_prediction_name: "Family A",
    probability: 0.9,
    probability_status: "reference_calibrated",
    results: [{ ...entry("model-a"), score: 0.9, probability: 0.9 }],
    used_outputs: 3,
    diagnostics: [],
    sequence: null,
    evidence: { label: "ok", reason: "ok", method: "test" },
    ...overrides,
  };
}

test("六种判定与九条规则的逐条行为", () => {
  assert.equal(VERDICT_LABELS.match, "一致");
  assert.equal(VERDICT_LABELS.same_family_downgrade, "同家族疑似降级");
  assert.equal(VERDICT_LABELS.cross_family_substitution, "跨家族疑似替换");
  assert.equal(VERDICT_LABELS.out_of_bank, "库外模型");
  assert.equal(VERDICT_LABELS.insufficient_evidence, "证据不足");
  assert.equal(VERDICT_LABELS.not_model, "非模型输出");
  assert.equal(MIN_PROBABILITY, 0.5);
  assert.match(FINGERPRINT_DISCLAIMER, /Dubias/);

  const rule1 = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis({ decision: "not_model", results: [] }),
  });
  assert.equal(rule1.code, "not_model");
  assert.equal(rule1.reason, "non_model_sequence");
  assert.equal(rule1.top, null);

  const rule2a = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis({ decision: "unscorable" }),
  });
  assert.equal(rule2a.code, "insufficient_evidence");
  assert.equal(rule2a.reason, "unscorable");

  const rule2b = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis({ results: [] }),
  });
  assert.equal(rule2b.code, "insufficient_evidence");
  assert.equal(rule2b.reason, "unscorable");

  const rule3 = evaluateVerdict({
    candidates: ["outside"],
    analysis: analysis({
      decision: "partial",
      probability: null,
      results: [{ ...entry("model-a"), score: 0.4, probability: null }],
    }),
  });
  assert.equal(rule3.code, "out_of_bank");
  assert.equal(rule3.reason, "claimed_not_in_bank");
  assert.equal(rule3.claimedEntry, null);
  assert.equal(rule3.claimed, "outside");

  const rule4 = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis({ decision: "partial", probability: 0.9 }),
  });
  assert.equal(rule4.code, "insufficient_evidence");
  assert.equal(rule4.reason, "partial_ranking");

  const rule5 = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis({ probability: null }),
  });
  assert.equal(rule5.code, "insufficient_evidence");
  assert.equal(rule5.reason, "uncalibrated");

  const rule6 = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis({ probability: 0.49 }),
  });
  assert.equal(rule6.code, "insufficient_evidence");
  assert.equal(rule6.reason, "low_probability");

  const rule7 = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis({ probability: 0.5 }),
  });
  assert.equal(rule7.code, "match");
  assert.equal(rule7.reason, "top_matches_claimed");
  assert.deepEqual(rule7.top, {
    model: "model-a",
    display_name: "MODEL-A",
    family: "fam-a",
    family_name: "fam-a",
    probability: 0.9,
  });

  const rule8 = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis({
      prediction: "model-b",
      family_prediction: "FAM-A",
      results: [
        { ...entry("model-b", "fam-a"), score: 0.8, probability: 0.8 },
        { ...entry("model-a", "fam-a"), score: 0.2, probability: 0.01 },
      ],
    }),
  });
  assert.equal(rule8.code, "same_family_downgrade");
  assert.equal(rule8.reason, "same_family_other_model");

  const rule9 = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis({
      prediction: "model-x",
      family_prediction: "fam-b",
      results: [
        { ...entry("model-x", "fam-b"), score: 0.8, probability: 0.8 },
        { ...entry("model-a", "fam-a"), score: 0.2, probability: 0.01 },
      ],
    }),
  });
  assert.equal(rule9.code, "cross_family_substitution");
  assert.equal(rule9.reason, "cross_family");

  const emptyFamily = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis({
      prediction: "model-x",
      family_prediction: "",
      results: [
        { ...entry("model-x", ""), score: 0.8, probability: 0.8 },
        { ...entry("model-a", ""), score: 0.2, probability: 0.01 },
      ],
    }),
  });
  assert.equal(emptyFamily.code, "cross_family_substitution");
});

test("规则顺序：out_of_bank 优先于 partial/uncalibrated/low_probability", () => {
  for (const overrides of [
    { decision: "partial" as const },
    { probability: null },
    { probability: 0.1 },
  ]) {
    const verdict = evaluateVerdict({
      candidates: ["missing"],
      analysis: analysis({
        ...overrides,
        results: [{ ...entry("model-a"), score: 0.9, probability: 0.9 }],
      }),
    });
    assert.equal(verdict.code, "out_of_bank");
  }
  const notModelEmpty = evaluateVerdict({
    candidates: [],
    analysis: analysis({ decision: "not_model", results: [] }),
  });
  assert.equal(notModelEmpty.code, "not_model");
});

test("candidates 优先级、claimed 与 responseModelMismatch", () => {
  const results = [
    { ...entry("second"), score: 0.9, probability: 0.9 },
    { ...entry("first"), score: 0.8, probability: 0.8 },
  ];
  const found = findClaimedInBank(["First", "second"], results);
  assert.equal(found?.model, "first");
  assert.equal(findClaimedInBank(["", "  "], results), null);
  assert.equal(findClaimedInBank([], results), null);

  const withDeclared = evaluateVerdict({
    candidates: ["declared", "other"],
    analysis: analysis(),
    responseModels: ["gpt-5-2025-01-01"],
  });
  assert.equal(withDeclared.code, "out_of_bank");
  assert.equal(withDeclared.claimed, "declared");
  assert.equal(withDeclared.responseModelMismatch, true);

  const matchedResponse = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis(),
    responseModels: ["model-a-2025-01-01"],
  });
  assert.equal(matchedResponse.code, "match");
  assert.equal(matchedResponse.responseModelMismatch, false);
  assert.deepEqual(matchedResponse.responseModels, ["model-a-2025-01-01"]);

  const noResponseModels = evaluateVerdict({
    candidates: ["model-a"],
    analysis: analysis(),
    responseModels: [],
  });
  assert.equal(noResponseModels.responseModelMismatch, false);
});

test("规范化：厂商前缀、global、tag、括号、日期与 latest 后缀", () => {
  assert.equal(normalizeModelName("OpenAI/GPT-4o"), "gpt-4o");
  assert.equal(normalizeModelName("  vendor/sub/model.name  "), "model-name");
  assert.equal(normalizeModelName("global:Claude Sonnet 4.5"), "claude-sonnet-4-5");
  assert.equal(normalizeModelName("GPT-4.1:free"), "gpt-4-1");
  assert.equal(normalizeModelName("model (preview)"), "model");
  assert.equal(normalizeModelName("foo...__  bar--baz"), "foo-bar-baz");
  assert.equal(normalizeModelName("---"), "");
  assert.equal(normalizeModelName("models/gemini_2.5-pro"), "gemini-2-5-pro");

  assert.equal(modelsMatch("gpt-4o-2025-01-01", "gpt-4o"), true);
  assert.equal(modelsMatch("gpt-4o-20250101", "GPT-4O"), true);
  assert.equal(modelsMatch("claude-3-2025", "claude-3"), true);
  assert.equal(modelsMatch("model-latest", "model"), true);
  assert.equal(modelsMatch("model-basic", "model"), true);
  assert.equal(modelsMatch("model-sg", "model"), true);
  assert.equal(modelsMatch("model-a", "model-b"), false);
});

test("isAlertVerdict 仅在启用列表中命中", () => {
  assert.equal(isAlertVerdict("not_model", ["not_model", "same_family_downgrade"]), true);
  assert.equal(isAlertVerdict("cross_family_substitution", ["not_model"]), false);
  assert.equal(isAlertVerdict("match", ["match"]), true);
  assert.equal(isAlertVerdict("out_of_bank", []), false);
});
