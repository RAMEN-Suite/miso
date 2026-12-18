import type { Request } from "express";
import type { SystemAttribute } from "../constants.js";
import type { ModelAttribute, ModelContext } from "../models/types.js";
import { getAttributeConfig } from "./modelHelper.js";

/** The property names of the system attributes of a node type or shape, by system attribute */
export type SystemAttributeNames = Partial<Record<SystemAttribute, string>>;

/** The time and user of one write, the same for all its nodes */
export interface SystemStamp {
  /** ISO 8601 in UTC; date times are stored as strings */
  now: string;
  /** For CREATED_BY, `undefined` if unknown */
  user: string | undefined;
}

/**
 * The stamp of a request.
 *
 * @param {Request} request - The request of the write.
 * @returns {SystemStamp} The current time and user.
 */
export function createSystemStamp(request: Request): SystemStamp {
  return { now: new Date().toISOString(), user: resolveCurrentUser(request) };
}

/**
 * The system attributes among a node's attributes, from their `system` mapping in the config.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute[]} attributes - All attributes of the node (inherited ones and, for annotations, those of the
 *   family node and the shape).
 * @returns {SystemAttributeNames} The mapped property names.
 */
export function getSystemAttributeNames(context: ModelContext, attributes: ModelAttribute[]): SystemAttributeNames {
  const names: SystemAttributeNames = {};

  for (const entry of attributes) {
    const role = getAttributeConfig(context, entry)?.system as SystemAttribute | undefined;

    if (role) {
      names[role] = entry.attribute.name;
    }
  }

  return names;
}

/**
 * The user who writes, for CREATED_BY. The place for a proxy header, a login or a name the user entered; there is no
 * source yet.
 *
 * @param {Request} _request - The request of the write.
 * @returns {string | undefined} The user, `undefined` if unknown.
 */
function resolveCurrentUser(_request: Request): string | undefined {
  return undefined;
}

/**
 * Replaces the client's system attribute values with the server's: MODIFIED_AT always, CREATED_* only on creation (the
 * write query keeps the stored ones on updates).
 *
 * @param {Record<string, unknown>} properties - The node's properties.
 * @param {SystemAttributeNames} names - Its system attributes.
 * @param {"created" | "modified"} status - The node's write status.
 * @param {SystemStamp} stamp - The write's stamp.
 * @returns {Record<string, unknown>} The stamped properties.
 */
export function stampSystemAttributes(
  properties: Record<string, unknown>,
  names: SystemAttributeNames,
  status: "created" | "modified",
  stamp: SystemStamp,
): Record<string, unknown> {
  const systemNames: string[] = Object.values(names);
  const stamped: Record<string, unknown> = Object.fromEntries(
    Object.entries(properties).filter(([name]) => !systemNames.includes(name)),
  );

  if (names.MODIFIED_AT) {
    stamped[names.MODIFIED_AT] = stamp.now;
  }

  if (status === "created") {
    if (names.CREATED_AT) {
      stamped[names.CREATED_AT] = stamp.now;
    }

    if (names.CREATED_BY && stamp.user !== undefined) {
      stamped[names.CREATED_BY] = stamp.user;
    }
  }

  return stamped;
}
