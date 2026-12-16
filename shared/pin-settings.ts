import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const pinSettings = defineSettings({
  id: "sidebar-pins",
  scope: "device",
  version: 1,
  schema: z.object({ roots: z.array(z.string()).default([]) }),
});
