import type { Comparison, DetectionRecord, HistorySummary } from "./fingerprint-schema.ts";

export const HISTORY_LIMIT = 200;
export const RAW_TEXT_LIMIT = 12_000;
export const TOP_RESULTS = 10;

export function compareWithPrevious(
  current: Pick<DetectionRecord, "target" | "verdict" | "analysis">,
  historyNewestFirst: readonly DetectionRecord[],
): Comparison | null {
  const previous = historyNewestFirst.find(
    (record) => record.target.key === current.target.key && record.status === "completed",
  );
  if (!previous) return null;
  const previousVerdict = previous.verdict?.code ?? null;
  const previousPrediction = previous.analysis?.prediction ?? null;
  const currentVerdict = current.verdict?.code ?? null;
  const currentPrediction = current.analysis?.prediction ?? null;
  return {
    previousId: previous.id,
    previousAt: previous.createdAt,
    previousVerdict,
    previousPrediction,
    verdictChanged: currentVerdict !== previousVerdict,
    predictionChanged: currentPrediction !== previousPrediction,
  };
}

export function insertRecord(
  history: readonly DetectionRecord[],
  record: DetectionRecord,
): DetectionRecord[] {
  return [record, ...history].slice(0, HISTORY_LIMIT);
}

export function summarize(record: DetectionRecord): HistorySummary {
  return {
    id: record.id,
    createdAt: record.createdAt,
    trigger: record.trigger,
    target: {
      key: record.target.key,
      kind: record.target.kind,
      label: record.target.label,
    },
    status: record.status,
    verdict: record.verdict?.code ?? null,
    predictionName: record.analysis?.prediction_name ?? null,
    probability: record.analysis?.probability ?? null,
    verdictChanged: record.comparison?.verdictChanged ?? false,
    predictionChanged: record.comparison?.predictionChanged ?? false,
    alertRaised: record.alert.raised,
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function exportFileName(now: Date): string {
  const y = now.getFullYear();
  const m = pad2(now.getMonth() + 1);
  const d = pad2(now.getDate());
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  const ss = pad2(now.getSeconds());
  return `paseo-plus-fingerprint-${y}${m}${d}-${hh}${mm}${ss}.json`;
}
