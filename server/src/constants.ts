import { error as neo4jError } from "neo4j-driver";
import type { ContentMedium } from "./models/types.js";
import type { Env } from "./schemas/env.schema.js";
import type { AttributeValueType } from "./utils/ramen.js";

/**
 * Path to the mounted configuration directory where the config can be stored.
 */
export const CONFIG_DIR: string = "/app/config";

/**
 * Maps the tool names used Miso-internally (e.g. by the frontend: `/api/tools/<name>/...`) to the environment
 * variable that holds that tool's base URL. The set of tool names is stable and maintained here; only
 * the URLs behind them change per deployment.
 */
export const TOOL_URL_MAPPING: Readonly<Record<string, keyof Env & `${string}_URL`>> = {
  tori: "TORI_URL",
  shoyu: "SHOYU_URL",
};

/**
 * The attribute holding the body of a Content, per medium (e.g. the `text` of a text Content). It is edited by the
 * medium's editor, never as a property. Mirrored in `client/src/config/medium.ts`.
 */
export const MEDIUM_ATTRIBUTES: Readonly<Partial<Record<ContentMedium, string>>> = {
  text: "text",
};

/**
 * Miso's system attributes. A model attribute mapped to one (`attributes[<ref>].system` in the config) is set by the
 * server, never by users. Mirrored in `client/src/config/systemAttributes.ts`.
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

/** The kinds of error responses, stable for clients to branch on. Mirrored in `client/src/config/errors.ts`. */
export const PROBLEM_CODES = [
  "validation-failed",
  "not-found",
  "conflict",
  "database-constraint",
  "database-unavailable",
  "database-query-failed",
  "config-invalid",
  "config-unavailable",
  "upstream-failed",
  "internal",
] as const;

/** The kind of an error response, see {@linkcode PROBLEM_CODES} */
export type ProblemCode = (typeof PROBLEM_CODES)[number];

/**
 * Neo4j status codes the app maps to its own errors, by their official names. The connection codes are the driver's own
 * constants; the others are from the {@link https://neo4j.com/docs/status-codes/5/errors/all-errors/ | Neo4j status code reference}.
 */
export const NEO4J_STATUS_CODES = {
  /** The database can't be reached */
  serviceUnavailable: neo4jError.SERVICE_UNAVAILABLE,
  /** The session's connection was lost */
  sessionExpired: neo4jError.SESSION_EXPIRED,
  /** A uniqueness or existence constraint was violated */
  constraintValidationFailed: "Neo.ClientError.Schema.ConstraintValidationFailed",
  /** The configured database (`DATABASE_NAME`) doesn't exist */
  databaseNotFound: "Neo.ClientError.Database.DatabaseNotFound",
  /** Prefix of the errors of a query itself: syntax, types, parameters */
  statementErrorPrefix: "Neo.ClientError.Statement.",
  /** Prefix of the errors of authentication and authorization, e.g. wrong credentials */
  securityErrorPrefix: "Neo.ClientError.Security.",
} as const;
