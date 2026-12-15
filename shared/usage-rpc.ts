import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { MAX_BATCH } from "./infer-rpc.ts";
import type { UsageResult, UsageStats } from "./usage.ts";

const count = z.int().nonnegative();
const milliseconds = z.number().nonnegative();
const stats = z.object({
  turns: count.nullable(),
  steps: count.nullable(),
  input: count.nullable(),
  cached: count.nullable(),
  uncached: count.nullish(),
  cacheWrite: count.nullish(),
  output: count.nullable(),
  timedOutput: count,
  durationMs: milliseconds,
  estimated: z.boolean(),
  modelMs: milliseconds.nullish(),
  toolMs: milliseconds.nullish(),
  ttftMs: milliseconds.nullish(),
  timing: z.enum(["decode", "response", "turn"]).optional(),
  ttftScope: z.enum(["step", "turn"]).optional(),
  toolEstimated: z.boolean().optional(),
}) satisfies z.ZodType<UsageStats>;

const result = z.object({
  agentId: z.uuid(),
  sessionKey: z.string().nullable(),
  stats: stats.nullable(),
}) satisfies z.ZodType<UsageResult>;

export const usageRpc = defineRpc({
  name: "team.usage",
  input: z.object({ agentIds: z.array(z.uuid()).max(MAX_BATCH) }),
  output: z.object({ results: z.array(result) }),
});
