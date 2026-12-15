import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import type { InferredProfile } from "./match";

export const MAX_BATCH = 200;

const match = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("exact"), profileId: z.string(), profileName: z.string() }),
  z.object({ kind: z.literal("role"), role: z.string(), substitute: z.boolean() }),
]) satisfies z.ZodType<InferredProfile>;

export const inferProfilesRpc = defineRpc({
  name: "team.infer-profiles",
  input: z.object({ agentIds: z.array(z.uuid()).max(MAX_BATCH) }),
  output: z.object({ results: z.array(z.object({ agentId: z.uuid(), match: match.nullable() })) }),
});
