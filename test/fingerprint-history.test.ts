import assert from "node:assert/strict";
import test from "node:test";
import {
  HISTORY_LIMIT,
  compareWithPrevious,
  exportFileName,
  insertRecord,
  summarize,
} from "../shared/fingerprint-history.ts";
import type {
  AnalysisSummary,
  BankEntry,
  DetectionRecord,
  Verdict,
  VerdictCode,
} from "../shared/fingerprint-schema.ts";

const bankEntry: BankEntry = {
  model: "model-a",
  display_name: "Model A",
  family: "fam-a",
  family_name: "Family A",
};

function makeAnalysis(prediction = "model-a"): AnalysisSummary {
  return {
    decision: "scored",
    prediction,
    prediction_name: prediction.toUpperCase(),
    family_prediction: "fam-a",
    family_prediction_name: "Family A",
    probability: 0.9,
    probability_status: "reference_calibrated",
    used_outputs: 3,
    diagnostics: [],
    sequence: null,
    evidence: { label: "ok", reason: "ok", method: "test" },
    top: [{ ...bankEntry, model: prediction, display_name: prediction.toUpperCase(), score: 0.9, probability: 0.9 }],
  };
}

function makeVerdict(code: VerdictCode = "match"): Verdict {
  return {
    code,
    reason: code === "match" ? "top_matches_claimed" : "cross_family",
    claimed: "model-a",
    claimedEntry: bankEntry,
    top: { ...bankEntry, probability: 0.9 },
    responseModels: [],
    responseModelMismatch: false,
  };
}

function makeRecord(id: string, overrides: Partial<DetectionRecord> = {}): DetectionRecord {
  return {
    id,
    version: 1,
    trigger: "manual",
    createdAt: "2026-12-20T10:00:00.000Z",
    finishedAt: "2026-12-20T10:00:10.000Z",
    target: {
      key: "external:https://api.example.com/v1|model-a",
      kind: "external",
      label: "Model A",
      provider: null,
      model: "model-a",
      claimedModel: "model-a",
      endpoint: "https://api.example.com/v1",
      api: "responses",
    },
    options: { count: 3, effort: "", stream: true, timeoutSec: 120 },
    status: "completed",
    error: null,
    bankBuiltAt: "2026-12-01T00:00:00.000Z",
    samples: [],
    analysis: makeAnalysis(),
    verdict: makeVerdict(),
    comparison: null,
    alert: { raised: false, notification: null },
    ...overrides,
  };
}

test("compareWithPrevious 忽略其他目标与失败记录，并标出变化", () => {
  const current = {
    target: makeRecord("c").target,
    verdict: makeVerdict("match"),
    analysis: makeAnalysis("model-a"),
  };
  assert.equal(compareWithPrevious(current, []), null);
  assert.equal(
    compareWithPrevious(current, [
      makeRecord("other", {
        target: { ...makeRecord("other").target, key: "preset:other" },
      }),
    ]),
    null,
  );

  const failed = makeRecord("failed", {
    status: "failed",
    error: "boom",
    analysis: null,
    verdict: null,
  });
  const completedSame = makeRecord("same", {
    createdAt: "2026-12-19T10:00:00.000Z",
    verdict: makeVerdict("match"),
    analysis: makeAnalysis("model-a"),
  });
  const sameComparison = compareWithPrevious(current, [failed, completedSame]);
  assert.deepEqual(sameComparison, {
    previousId: "same",
    previousAt: "2026-12-19T10:00:00.000Z",
    previousVerdict: "match",
    previousPrediction: "model-a",
    verdictChanged: false,
    predictionChanged: false,
  });

  const changed = compareWithPrevious(
    {
      target: makeRecord("c").target,
      verdict: makeVerdict("cross_family_substitution"),
      analysis: makeAnalysis("model-b"),
    },
    [completedSame],
  );
  assert.equal(changed?.verdictChanged, true);
  assert.equal(changed?.predictionChanged, true);
  assert.equal(changed?.previousVerdict, "match");
  assert.equal(changed?.previousPrediction, "model-a");
});

test("insertRecord 新记录在前、不修改入参并截断到 200 条", () => {
  const initial = [makeRecord("old-1"), makeRecord("old-2")];
  const inserted = insertRecord(initial, makeRecord("new"));
  assert.deepEqual(
    inserted.map((record) => record.id),
    ["new", "old-1", "old-2"],
  );
  assert.equal(initial.length, 2);

  let history: DetectionRecord[] = [];
  for (let index = 0; index < HISTORY_LIMIT + 5; index += 1) {
    history = insertRecord(history, makeRecord(`r-${index}`));
  }
  assert.equal(history.length, HISTORY_LIMIT);
  assert.equal(history[0].id, `r-${HISTORY_LIMIT + 4}`);
  assert.equal(history[HISTORY_LIMIT - 1].id, "r-5");
});

test("summarize 输出历史摘要字段", () => {
  const record = makeRecord("summary", {
    trigger: "scheduled",
    status: "failed",
    verdict: makeVerdict("same_family_downgrade"),
    analysis: makeAnalysis("model-b"),
    comparison: {
      previousId: "prev",
      previousAt: "2026-12-19T10:00:00.000Z",
      previousVerdict: "match",
      previousPrediction: "model-a",
      verdictChanged: true,
      predictionChanged: true,
    },
    alert: { raised: true, notification: "sent" },
  });
  assert.deepEqual(summarize(record), {
    id: "summary",
    createdAt: record.createdAt,
    trigger: "scheduled",
    target: { key: record.target.key, kind: "external", label: "Model A" },
    status: "failed",
    verdict: "same_family_downgrade",
    predictionName: "MODEL-B",
    probability: 0.9,
    verdictChanged: true,
    predictionChanged: true,
    alertRaised: true,
  });

  const empty = makeRecord("empty", { analysis: null, verdict: null });
  const summary = summarize(empty);
  assert.equal(summary.verdict, null);
  assert.equal(summary.predictionName, null);
  assert.equal(summary.probability, null);
  assert.equal(summary.verdictChanged, false);
  assert.equal(summary.predictionChanged, false);
});

test("exportFileName 格式固定为年月日-时分秒", () => {
  const now = new Date(2026, 0, 2, 3, 4, 5);
  assert.equal(exportFileName(now), "paseo-plus-fingerprint-20260102-030405.json");
});
