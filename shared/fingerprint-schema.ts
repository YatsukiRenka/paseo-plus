import { z } from "zod";

export const FINGERPRINT_VERDICTS = [
  "match",
  "same_family_downgrade",
  "cross_family_substitution",
  "out_of_bank",
  "insufficient_evidence",
  "not_model",
] as const;

export const VerdictCodeSchema = z.enum(FINGERPRINT_VERDICTS);
export type VerdictCode = (typeof FINGERPRINT_VERDICTS)[number];

export const VerdictReasonSchema = z.enum([
  "non_model_sequence",
  "unscorable",
  "claimed_not_in_bank",
  "partial_ranking",
  "uncalibrated",
  "low_probability",
  "top_matches_claimed",
  "same_family_other_model",
  "cross_family",
]);
export type VerdictReason = z.infer<typeof VerdictReasonSchema>;

export const ApiSchema = z.enum(["responses", "chat_completions", "messages", "gemini"]);
export type Api = z.infer<typeof ApiSchema>;

export const ApiChoiceSchema = z.enum(["responses", "chat_completions", "messages", "gemini", "auto"]);
export type ApiChoice = z.infer<typeof ApiChoiceSchema>;

export const SampleStateSchema = z.enum([
  "queued",
  "waiting",
  "streaming",
  "complete",
  "truncated",
  "failed",
  "cancelled",
]);
export type SampleState = z.infer<typeof SampleStateSchema>;

export const ChallengeLanguageSchema = z.enum(["zh", "en", "ja", "ko", "fr", "unknown"]);
export type ChallengeLanguage = z.infer<typeof ChallengeLanguageSchema>;

export const RunOptionsSchema = z.object({
  count: z
    .union([z.literal(1), z.literal(3)], { error: "轮数只能是 1 或 3" })
    .default(3),
  effort: z.string().max(32, "思考强度最长 32 个字符").default(""),
  stream: z.boolean().default(true),
  timeoutSec: z
    .number({ error: "超时必须是数字" })
    .int("超时必须是整数")
    .min(10, "超时必须为 10–1800 秒")
    .max(1800, "超时必须为 10–1800 秒")
    .optional(),
});

export type RunOptions = {
  count: 1 | 3;
  effort: string;
  stream: boolean;
  timeoutSec?: number;
};

export const ResolvedRunOptionsSchema = z.object({
  count: z.union([z.literal(1), z.literal(3)]),
  effort: z.string().max(32),
  stream: z.boolean(),
  timeoutSec: z.number().int().min(10).max(1800),
});

export type ResolvedRunOptions = Required<RunOptions>;

export const RunTargetInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("paseo"),
    provider: z.string().min(1).max(256),
    model: z.string().min(1).max(512),
    claimedModel: z.string().max(512).optional(),
  }),
  z.object({
    kind: z.literal("profile"),
    profileId: z.string().min(1).max(512),
    claimedModel: z.string().max(512).optional(),
  }),
  z.object({
    kind: z.literal("preset"),
    presetId: z.string().min(1).max(512),
  }),
  z.object({
    kind: z.literal("external"),
    baseUrl: z.string().min(1).max(2048),
    model: z.string().min(1).max(256),
    api: ApiChoiceSchema,
    apiKey: z.string().min(1).max(4096),
    claimedModel: z.string().max(512).optional(),
  }),
]);

export type RunTargetInput = z.infer<typeof RunTargetInputSchema>;

export const TargetSnapshotSchema = z.object({
  key: z.string(),
  kind: z.enum(["paseo", "profile", "preset", "external"]),
  label: z.string(),
  provider: z.string().nullable(),
  model: z.string(),
  claimedModel: z.string(),
  endpoint: z.string().nullable(),
  api: ApiSchema.nullable(),
});

export type TargetSnapshot = z.infer<typeof TargetSnapshotSchema>;

export const SampleProgressSchema = z.object({
  index: z.number().int().min(0),
  state: SampleStateSchema,
  count: z.number().int().min(0),
  expected_count: z.number().int().min(0),
  first_byte_ms: z.number().nullable(),
  duration_ms: z.number().nullable(),
  response_model: z.string().nullable(),
  error: z.string().nullable(),
  language: ChallengeLanguageSchema,
  prompt: z.string(),
});

export type SampleProgress = z.infer<typeof SampleProgressSchema>;

export const SampleRecordSchema = SampleProgressSchema.extend({
  raw_text: z.string(),
  parsed: z.array(z.number()),
});

export type SampleRecord = z.infer<typeof SampleRecordSchema>;

export const BankEntrySchema = z.object({
  model: z.string(),
  display_name: z.string(),
  family: z.string(),
  family_name: z.string(),
});

export type BankEntry = z.infer<typeof BankEntrySchema>;

export const DiagnosticSchema = z.object({
  index: z.number(),
  parsed_numbers: z.number(),
  minimum_numbers: z.number(),
  accepted: z.boolean(),
  raw_out_of_range_count: z.number(),
});

export type Diagnostic = z.infer<typeof DiagnosticSchema>;

export const AnalysisSummarySchema = z.object({
  decision: z.enum(["scored", "partial", "unscorable", "not_model"]),
  prediction: z.string(),
  prediction_name: z.string(),
  family_prediction: z.string(),
  family_prediction_name: z.string(),
  probability: z.number().nullable(),
  probability_status: z.enum(["unavailable", "reference_calibrated"]),
  used_outputs: z.number(),
  diagnostics: z.array(DiagnosticSchema),
  sequence: z
    .object({
      autocorrelation: z.number(),
      small_step_share: z.number(),
      model_like: z.boolean(),
    })
    .nullable(),
  evidence: z.object({
    label: z.string(),
    reason: z.string(),
    method: z.string(),
  }),
  top: z.array(
    BankEntrySchema.extend({
      score: z.number(),
      probability: z.number().nullable(),
    }),
  ),
});

export type AnalysisSummary = z.infer<typeof AnalysisSummarySchema>;

export const VerdictSchema = z.object({
  code: VerdictCodeSchema,
  reason: VerdictReasonSchema,
  claimed: z.string(),
  claimedEntry: BankEntrySchema.nullable(),
  top: BankEntrySchema.extend({ probability: z.number().nullable() }).nullable(),
  responseModels: z.array(z.string()),
  responseModelMismatch: z.boolean(),
});

export type Verdict = z.infer<typeof VerdictSchema>;

export const ComparisonSchema = z.object({
  previousId: z.string(),
  previousAt: z.string(),
  previousVerdict: VerdictCodeSchema.nullable(),
  previousPrediction: z.string().nullable(),
  verdictChanged: z.boolean(),
  predictionChanged: z.boolean(),
});

export type Comparison = z.infer<typeof ComparisonSchema>;

export const AlertNotificationSchema = z.enum([
  "sent",
  "suppressed",
  "deduplicated",
  "rate_limited",
  "muted",
  "failed",
]);

export type AlertNotification = z.infer<typeof AlertNotificationSchema>;

export const DetectionRecordSchema = z.object({
  id: z.string(),
  version: z.literal(1),
  trigger: z.enum(["manual", "scheduled"]),
  createdAt: z.string(),
  finishedAt: z.string(),
  target: TargetSnapshotSchema,
  options: ResolvedRunOptionsSchema,
  status: z.enum(["completed", "failed"]),
  error: z.string().nullable(),
  bankBuiltAt: z.string().nullable(),
  samples: z.array(SampleRecordSchema),
  analysis: AnalysisSummarySchema.nullable(),
  verdict: VerdictSchema.nullable(),
  comparison: ComparisonSchema.nullable(),
  alert: z.object({
    raised: z.boolean(),
    notification: AlertNotificationSchema.nullable(),
  }),
});

export type DetectionRecord = z.infer<typeof DetectionRecordSchema>;

export const HistorySummarySchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  trigger: z.enum(["manual", "scheduled"]),
  target: TargetSnapshotSchema.pick({ key: true, kind: true, label: true }),
  status: z.enum(["completed", "failed"]),
  verdict: VerdictCodeSchema.nullable(),
  predictionName: z.string().nullable(),
  probability: z.number().nullable(),
  verdictChanged: z.boolean(),
  predictionChanged: z.boolean(),
  alertRaised: z.boolean(),
});

export type HistorySummary = z.infer<typeof HistorySummarySchema>;

export const RunViewSchema = z.object({
  runId: z.string(),
  trigger: z.enum(["manual", "scheduled"]),
  target: TargetSnapshotSchema,
  options: ResolvedRunOptionsSchema,
  state: z.enum(["queued", "running", "completed", "failed", "cancelled"]),
  phase: z.enum(["resolving", "bank", "probing", "sampling", "scoring"]).nullable(),
  queuedAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  samples: z.array(SampleProgressSchema),
  recordId: z.string().nullable(),
  verdict: VerdictCodeSchema.nullable(),
  error: z.string().nullable(),
});

export type RunView = z.infer<typeof RunViewSchema>;

export const BankStatusSchema = z.object({
  state: z.enum(["unloaded", "loading", "ready", "error"]),
  mode: z.enum(["online", "offline"]),
  sourceKind: z.enum(["remote", "cache", "offline_dir"]).nullable(),
  builtAt: z.string().nullable(),
  cacheUpdatedAt: z.string().nullable(),
  offlineDir: z.string(),
  autoUpdate: z.boolean(),
  refreshing: z.boolean(),
  error: z.string().nullable(),
  sources: z.array(z.string()),
});

export type BankStatus = z.infer<typeof BankStatusSchema>;

export const SchedulerStatusSchema = z.object({
  enabled: z.boolean(),
  intervalHours: z.union([z.literal(6), z.literal(12), z.literal(24)]),
  running: z.boolean(),
  waitingForHost: z.boolean(),
  nextDueAt: z.string().nullable(),
  targets: z.array(
    z.object({
      key: z.string(),
      label: z.string().nullable(),
      missing: z.boolean(),
      lastRunAt: z.string().nullable(),
      lastVerdict: VerdictCodeSchema.nullable(),
    }),
  ),
});

export type SchedulerStatus = z.infer<typeof SchedulerStatusSchema>;

export const StatusEventSchema = z.object({
  active: RunViewSchema.nullable(),
  queued: z.array(RunViewSchema),
  lastFinished: RunViewSchema.nullable(),
  bank: BankStatusSchema,
  scheduler: SchedulerStatusSchema,
  unread: z.number().int().min(0),
});

export type StatusEvent = z.infer<typeof StatusEventSchema>;

export const AlertsEventSchema = z.object({
  unread: z.number().int().min(0),
  lastAlertAt: z.string().nullable(),
});

export type AlertsEvent = z.infer<typeof AlertsEventSchema>;

export const PaseoModelTargetSchema = z.object({
  key: z.string(),
  provider: z.string(),
  providerLabel: z.string(),
  providerStatus: z.enum(["ready", "loading", "error", "unavailable"]),
  enabled: z.boolean(),
  model: z.string(),
  modelLabel: z.string(),
  aliases: z.array(z.string()),
  thinkingOptions: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      isDefault: z.boolean(),
    }),
  ),
  lowThinkingId: z.string().nullable(),
});

export type PaseoModelTarget = z.infer<typeof PaseoModelTargetSchema>;

export const ProfileTargetSchema = z.object({
  key: z.string(),
  profileId: z.string(),
  name: z.string(),
  provider: z.string(),
  model: z.string().nullable(),
  resolvedModel: z.string().nullable(),
  thinkingOptionId: z.string().nullable(),
  error: z.string().nullable(),
});

export type ProfileTarget = z.infer<typeof ProfileTargetSchema>;

export const PresetViewSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  baseUrl: z.string(),
  model: z.string(),
  api: ApiChoiceSchema,
  detectedApi: ApiSchema.nullable(),
  claimedModel: z.string(),
  effort: z.string(),
  secret: z.union([
    z.object({ kind: z.literal("env"), name: z.string() }),
    z.object({ kind: z.literal("dpapi") }),
  ]),
  updatedAt: z.string(),
});

export type PresetView = z.infer<typeof PresetViewSchema>;

export const TargetsResultSchema = z.object({
  models: z.array(PaseoModelTargetSchema),
  profiles: z.array(ProfileTargetSchema),
  presets: z.array(PresetViewSchema),
  providersLoading: z.boolean(),
  error: z.string().nullable(),
  capabilities: z.object({ dpapi: z.boolean() }),
});

export type TargetsResult = z.infer<typeof TargetsResultSchema>;

export const StoredSecretSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("env"), name: z.string() }),
  z.object({ kind: z.literal("dpapi"), blob: z.string() }),
]);

export type StoredSecret = z.infer<typeof StoredSecretSchema>;

export const StoredPresetSchema = z.object({
  id: z.string(),
  name: z.string(),
  baseUrl: z.string(),
  model: z.string(),
  api: ApiChoiceSchema,
  detectedApi: ApiSchema.nullable(),
  claimedModel: z.string(),
  effort: z.string(),
  secret: StoredSecretSchema,
  updatedAt: z.string(),
});

export type StoredPreset = z.infer<typeof StoredPresetSchema>;

export const PresetsFileSchema = z.object({
  version: z.literal(1),
  presets: z.array(StoredPresetSchema),
});

export type PresetsFile = z.infer<typeof PresetsFileSchema>;

export const HistoryFileSchema = z.object({
  version: z.literal(1),
  records: z.array(DetectionRecordSchema),
});

export type HistoryFile = z.infer<typeof HistoryFileSchema>;

export const FingerprintStateSchema = z.object({
  version: z.literal(1),
  unread: z.number().int().min(0),
  lastAlertAt: z.string().nullable(),
  lastRuns: z.record(
    z.string(),
    z.object({
      at: z.string(),
      verdict: VerdictCodeSchema.nullable(),
    }),
  ),
});

export type FingerprintState = z.infer<typeof FingerprintStateSchema>;

export const PresetSaveInputSchema = z.object({
  id: z.string().min(1).max(512).optional(),
  name: z.string().trim().min(1, "名称不能为空").max(80, "名称最长 80 个字符"),
  baseUrl: z.string().trim().min(1, "API 地址不能为空").max(2048, "API 地址最长 2048 个字符"),
  model: z.string().trim().min(1, "模型不能为空").max(256, "模型最长 256 个字符"),
  api: ApiChoiceSchema,
  claimedModel: z.string().trim().max(512).optional(),
  effort: z.string().max(32).optional(),
  secret: z.union([
    z.object({ kind: z.literal("keep") }),
    z.object({ kind: z.literal("env"), name: z.string() }),
    z.object({
      kind: z.literal("dpapi"),
      apiKey: z.string().min(1, "API Key 不能为空").max(4096, "API Key 过长"),
    }),
  ]),
});

export type PresetSaveInput = z.infer<typeof PresetSaveInputSchema>;

export function validatePresetBaseUrl(raw: string): string {
  const value = raw.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("API 地址必须是有效的 HTTP 或 HTTPS 地址");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("API 地址只支持 http 或 https 协议");
  }
  if (!url.hostname) {
    throw new Error("API 地址必须包含主机名");
  }
  if (url.username || url.password) {
    throw new Error("API 地址不能包含用户名或密码");
  }
  if (url.search) {
    throw new Error("API 地址不能包含查询串");
  }
  if (url.hash) {
    throw new Error("API 地址不能包含片段");
  }
  return value;
}
