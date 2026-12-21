import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import {
  AlertsEventSchema,
  BankStatusSchema,
  DetectionRecordSchema,
  HistorySummarySchema,
  PresetSaveInputSchema,
  PresetViewSchema,
  RunTargetInputSchema,
  RunOptionsSchema,
  RunViewSchema,
  StatusEventSchema,
  TargetsResultSchema,
} from "./fingerprint-schema.ts";

export const listFingerprintTargetsRpc = defineRpc({
  name: "fingerprint.targets.list",
  input: z.object({ refresh: z.boolean().optional() }),
  output: TargetsResultSchema,
});

export const saveFingerprintPresetRpc = defineRpc({
  name: "fingerprint.presets.save",
  input: PresetSaveInputSchema,
  output: PresetViewSchema,
});

export const deleteFingerprintPresetRpc = defineRpc({
  name: "fingerprint.presets.delete",
  input: z.object({ id: z.string().min(1).max(512) }),
  output: z.object({ ok: z.literal(true) }),
});

export const startFingerprintRunRpc = defineRpc({
  name: "fingerprint.run.start",
  input: z.object({ target: RunTargetInputSchema, options: RunOptionsSchema }),
  output: RunViewSchema,
});

export const cancelFingerprintRunRpc = defineRpc({
  name: "fingerprint.run.cancel",
  input: z.object({ runId: z.string().min(1) }),
  output: z.object({ ok: z.boolean() }),
});

export const watchFingerprintStatusSubscription = defineSubscription({
  name: "fingerprint.status.watch",
  input: z.object({}),
  event: StatusEventSchema,
});

export const watchFingerprintAlertsSubscription = defineSubscription({
  name: "fingerprint.alerts.watch",
  input: z.object({}),
  event: AlertsEventSchema,
});

export const ackFingerprintAlertsRpc = defineRpc({
  name: "fingerprint.alerts.ack",
  input: z.object({}),
  output: AlertsEventSchema,
});

export const listFingerprintHistoryRpc = defineRpc({
  name: "fingerprint.history.list",
  input: z.object({
    targetKey: z.string().max(512).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.object({
    records: z.array(HistorySummarySchema),
    warning: z.string().nullable(),
  }),
});

export const getFingerprintHistoryRpc = defineRpc({
  name: "fingerprint.history.get",
  input: z.object({ id: z.string().min(1).max(512) }),
  output: DetectionRecordSchema.nullable(),
});

export const deleteFingerprintHistoryRpc = defineRpc({
  name: "fingerprint.history.delete",
  input: z.union([
    z.object({ ids: z.array(z.string().min(1).max(512)) }),
    z.object({ all: z.literal(true) }),
  ]),
  output: z.object({ removed: z.number().int().min(0) }),
});

export const exportFingerprintHistoryRpc = defineRpc({
  name: "fingerprint.history.export",
  input: z.object({ ids: z.array(z.string().min(1).max(512)).optional() }),
  output: z.object({ fileName: z.string(), json: z.string() }),
});

export const refreshFingerprintBankRpc = defineRpc({
  name: "fingerprint.bank.refresh",
  input: z.object({}),
  output: BankStatusSchema,
});

export const checkFingerprintBankDirRpc = defineRpc({
  name: "fingerprint.bank.check-dir",
  input: z.object({ dir: z.string().max(1024) }),
  output: z.object({ ok: z.boolean(), missing: z.array(z.string()) }),
});
