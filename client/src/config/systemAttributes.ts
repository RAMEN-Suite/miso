import type { AttributeValueType } from "./ramen";

/**
 * Miso's system attributes. A model attribute mapped to one (`attributes[<ref>].system` in the config) is set by the
 * server, never by users. Mirrored in `server/src/constants.ts`.
 */
export const SYSTEM_ATTRIBUTES = ["CREATED_AT", "MODIFIED_AT", "CREATED_BY"] as const;

/** A system attribute, see {@linkcode SYSTEM_ATTRIBUTES} */
export type SystemAttribute = (typeof SYSTEM_ATTRIBUTES)[number];

/** The value type of the model attribute a system attribute can be mapped to (always single-valued) */
export const SYSTEM_ATTRIBUTE_TYPES: Readonly<Record<SystemAttribute, AttributeValueType>> = {
  CREATED_AT: "DateTime",
  MODIFIED_AT: "DateTime",
  CREATED_BY: "String",
};
