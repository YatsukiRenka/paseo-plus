import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const AutoProfileStateSchema = z.object({
  lastSelectedProfileId: z.string().nullable(),
});

export type AutoProfileState = z.infer<typeof AutoProfileStateSchema>;

export const getAutoProfileStateRpc = defineRpc({
  name: "auto-profile.state.get",
  input: z.object({}),
  output: AutoProfileStateSchema,
});

export const setLastSelectedProfileRpc = defineRpc({
  name: "auto-profile.state.set-last-selected",
  input: z.object({ profileId: z.string().nullable() }),
  output: AutoProfileStateSchema,
});

export const watchAutoProfileStateSubscription = defineSubscription({
  name: "auto-profile.state.watch",
  input: z.object({}),
  event: AutoProfileStateSchema,
});
