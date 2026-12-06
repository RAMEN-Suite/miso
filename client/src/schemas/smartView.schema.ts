import { z } from "zod";
import type { SmartView } from "../models/types";
import { filterRuleSchema, uuidSchema } from "./requestFormats.schema";

/**
 * A smart view as stored in the browser's local storage, see {@linkcode SmartView}. Its scope is one of the hierarchy
 * scopes a view can have.
 */
export const smartViewSchema: z.ZodType<SmartView> = z.object({
  uuid: uuidSchema,
  label: z.string(),
  appearance: z.object({ icon: z.string().optional() }).optional(),
  config: z.object({
    scope: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("all") }),
      z.object({ kind: z.literal("descendants"), ancestorUuid: uuidSchema }),
    ]),
    filters: z.array(filterRuleSchema),
  }),
});
