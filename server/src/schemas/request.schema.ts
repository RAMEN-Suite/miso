import { z } from "zod";
import ValidationError from "../errors/validation.error.js";
import logger from "../logger.js";
import { filterRuleSchema, hierarchyScopeSchema, sortTargetSchema, uuidSchema } from "./requestFormats.schema.js";

/**
 * Server-side parsing of requests. The formats shared with the client (scope, filters, sort, write payload) are in
 * `requestFormats.schema.ts`; this file adds the lenient handling of the listing parameters and the request parts that
 * only the server reads.
 *
 * @packageDocumentation
 */

/** Page size of a listing without a valid `limit` */
const DEFAULT_PAGINATION_LIMIT = 50 as const;

/** Largest page size, a larger `limit` is capped */
const MAX_PAGINATION_LIMIT = 1000 as const;

/** Most uuids of a batch operation, e.g. a delete */
const MAX_BATCH_UUIDS = 1000 as const;

/** A comma-separated list in a query string, without empty entries */
export const commaListSchema = z.string().transform((value: string) => value.split(",").filter((entry) => entry.trim() !== ""));

/** A non-empty list of uuids for batch operations, de-duplicated */
export const uuidListSchema = z
  .array(uuidSchema)
  .min(1)
  .max(MAX_BATCH_UUIDS)
  .transform((uuids: string[]) => [...new Set(uuids)]);

/** Request params of the routes for a single node */
export const uuidParamsSchema = z.object({ uuid: uuidSchema });

/** The page size of a listing: forgiving, a missing or invalid value gets the default and a too large one is capped */
export const paginationLimitSchema = z.coerce
  .number()
  .int()
  .positive()
  .transform((limit: number) => Math.min(limit, MAX_PAGINATION_LIMIT))
  .catch(DEFAULT_PAGINATION_LIMIT);

/**
 * The sort direction of a listing. Deliberately forgiving: anything that is not `asc` or `desc` falls back to `asc`
 * and is logged, since a wrong direction shows the listing in the wrong order, which the user sees and fixes with one
 * click.
 */
const sortDirectionSchema = z
  .enum(["asc", "desc", "ASC", "DESC"])
  .transform((order) => (order === "desc" || order === "DESC" ? "desc" : "asc"))
  .catch(({ value }) => {
    logger.warn(`Invalid sort direction "${String(value)}", sorted ascending`);

    return "asc" as const;
  });

/**
 * The body of `POST /hierarchy/query`. Missing filters are no filters, a missing sort sorts by `distinct`. The fields
 * of the filter and sort targets and the condition values are checked against the model afterwards, by
 * `checkTargetField` and `coerceFilterSpec`.
 */
export const hierarchyQueryBodySchema = z.object({
  scope: hierarchyScopeSchema,
  filters: z
    .array(filterRuleSchema)
    .nullish()
    .transform((rules) => rules ?? []),
  sort: sortTargetSchema.nullish().transform((sort) => sort ?? { kind: "distinct" as const }),
  order: sortDirectionSchema,
  limit: paginationLimitSchema,
  cursor: z.string().nullish(),
});

/**
 * Parses a part of a request (params, query or body) with the given schema.
 *
 * @param {T} schema - The schema of the request part.
 * @param {unknown} value - The request part.
 * @returns {z.infer<T>} The parsed value.
 * @throws {ValidationError} If the value doesn't match the schema, with the problems as message.
 */
export function parseRequest<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);

  if (!result.success) {
    throw new ValidationError(z.prettifyError(result.error));
  }

  return result.data;
}
