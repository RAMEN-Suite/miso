import { z } from "zod";
import ValidationError from "../errors/validation.error.js";
import logger from "../logger.js";

/**
 * How a single condition compares. Mirror of the client type — kept deliberately
 * framework-neutral, so a table library on the client is a translation concern and not a wire one.
 */
export type FilterComparator = z.infer<typeof filterComparatorSchema>;

/** A single condition/constraint for filtering a list of nodes. */
export type FilterCondition = z.infer<typeof filterConditionSchema>;

/** How the conditions of a rule are concatenated */
export type FilterOperator = z.infer<typeof filterOperatorSchema>;

/** A target and its conditions, which are applied together with the concatenation operator */
export type FilterRule = z.infer<typeof filterRuleSchema>;

/** All rules of a listing. Rules are ANDed with each other. */
export type FilterSpec = FilterRule[];

/**
 * What a rule or a sort points at. Shared by both, so anything filterable is sortable and both
 * resolve through one expression builder (`targetExpression`). See the schemas of the kinds.
 */
export type FilterTarget = z.infer<typeof filterTargetSchema>;

/**
 * Which set of nodes a hierarchy listing is drawn from. This is the *scope*, not a filter:
 * a {@link FilterSpec} narrows a set, a scope defines it, and the five kinds are mutually
 * exclusive.
 *
 * - `children`: the direct `PART_OF` children of one Collection (the column view below level 0).
 * - `descendants`: everything below one Collection, at any depth of the `PART_OF` hierarchy
 *   (level 0 of a smart view that searches inside a Collection).
 * - `top`: the top of the `PART_OF` hierarchy (level 0 of the database root).
 * - `all`: every Collection and Content, wherever it sits in the hierarchy (level 0 of a smart
 *   view that searches everywhere).
 * - `uuids`: an explicit set of nodes, gathered client-side and independent of `PART_OF`
 *   (level 0 of a tag root). The nodes may sit anywhere in the graph.
 */
export type HierarchyScope = z.infer<typeof hierarchyScopeSchema>;

/** A write payload as parsed by {@linkcode writePayloadSchema}: only nodes and relations that change */
export type WritePayload = z.infer<typeof writePayloadSchema>;

/** Page size of a listing without a valid `limit` */
const DEFAULT_PAGINATION_LIMIT = 50 as const;

/** Largest page size, a larger `limit` is capped */
const MAX_PAGINATION_LIMIT = 1000 as const;

/** Most uuids of a `uuids` scope */
const MAX_SCOPE_UUIDS = 10000 as const;

/** Most uuids of a batch operation, e.g. a delete */
const MAX_BATCH_UUIDS = 1000 as const;

/** Comparators whose value is a list rather than a raw value. */
export const LIST_COMPARATORS: readonly FilterComparator[] = ["in", "between"];

/** A uuid: any non-empty string, the stored uuids aren't guaranteed to be RFC 9562 conform */
export const uuidSchema = z.string().min(1);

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

/** Which set of nodes a hierarchy listing is drawn from, see {@linkcode HierarchyScope} */
const hierarchyScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("children"), parentUuid: uuidSchema }),
  z.object({ kind: z.literal("descendants"), ancestorUuid: uuidSchema }),
  z.object({ kind: z.literal("top") }),
  z.object({ kind: z.literal("all") }),
  z.object({ kind: z.literal("uuids"), uuids: z.array(z.string()).max(MAX_SCOPE_UUIDS) }),
]);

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

/** A node property: `n.<field>`. The only target whose name is interpolated into Cypher, see `checkTargetField`. */
const propertyTargetSchema = z.object({ kind: z.literal("property"), field: z.string().min(1) });

/** The node's default value to fulltext-search — `label`, falling back to a `text` preview. */
const distinctTargetSchema = z.object({ kind: z.literal("distinct") });

/**
 * The node's type: an `in` condition over classifier refs matches nodes of these types and their refinements (resolved
 * to labels on the server). Filter only — not a valid sort target.
 */
const classifierTargetSchema = z.object({ kind: z.literal("classifier") });

/** What a rule points at, see {@linkcode FilterTarget} */
const filterTargetSchema = z.discriminatedUnion("kind", [propertyTargetSchema, distinctTargetSchema, classifierTargetSchema]);

/** What a listing is sorted by: any filter target but the node type. A missing sort sorts by `distinct`. */
const sortTargetSchema = z
  .discriminatedUnion("kind", [propertyTargetSchema, distinctTargetSchema])
  .nullish()
  .transform((sort) => sort ?? { kind: "distinct" as const });

const filterComparatorSchema = z.enum([
  "contains",
  "notContains",
  "startsWith",
  "endsWith",
  "equals",
  "notEquals",
  "lt",
  "lte",
  "gt",
  "gte",
  "between",
  "in",
  "dateIs",
  "dateBefore",
  "dateAfter",
  "isEmpty",
  "isNotEmpty",
]);

/** The concatenation operator of a rule, in either case */
const filterOperatorSchema = z
  .enum(["and", "or", "AND", "OR"])
  .transform((operator) => (operator === "or" || operator === "OR" ? "or" : "and"));

/**
 * A condition of a rule. The list comparators (`in`, `between`) need a list, unless the value is empty: conditions
 * without input are dropped later. Whether the comparator and the value fit the target's datatype depends on the
 * model and is checked by `coerceFilterSpec`.
 */
const filterConditionSchema = z
  .object({ comparator: filterComparatorSchema, value: z.unknown().optional() })
  .superRefine(({ comparator, value }, ctx) => {
    if (!LIST_COMPARATORS.includes(comparator) || isEmptyFilterValue(value)) {
      return;
    }

    if (!Array.isArray(value)) {
      ctx.addIssue({ code: "custom", path: ["value"], message: `Comparator "${comparator}" needs an array value.` });
    } else if (comparator === "between" && value.length !== 2) {
      ctx.addIssue({ code: "custom", path: ["value"], message: `Comparator "between" needs exactly two values.` });
    }
  });

/** A filter rule. The conditions of a `classifier` rule can only be an `in` over classifier refs. */
const filterRuleSchema = z
  .object({ target: filterTargetSchema, operator: filterOperatorSchema, conditions: z.array(filterConditionSchema) })
  .superRefine(({ target, conditions }, ctx) => {
    if (target.kind !== "classifier") {
      return;
    }

    conditions.forEach(({ comparator, value }, index) => {
      if (comparator !== "in" || !Array.isArray(value) || value.some((ref) => typeof ref !== "string")) {
        ctx.addIssue({
          code: "custom",
          path: ["conditions", index],
          message: "A `classifier` rule needs an `in` comparator over an array of classifier refs.",
        });
      }
    });
  });

/**
 * The body of `POST /hierarchy/query`. The fields of the filter and sort targets and the condition values are checked
 * against the model afterwards, by `checkTargetField` and `coerceFilterSpec`.
 */
export const hierarchyQueryBodySchema = z.object({
  scope: hierarchyScopeSchema,
  filters: z
    .array(filterRuleSchema)
    .nullish()
    .transform((rules) => rules ?? []),
  sort: sortTargetSchema,
  order: sortDirectionSchema,
  limit: paginationLimitSchema,
  cursor: z.string().nullish(),
});

/** A node of a write payload. Its classifier, shape and property values are checked against the model later. */
const writeNodeSchema = z.looseObject({
  status: z.enum(["created", "modified", "deleted"]),
  classifierRef: z.string().nullable(),
  shapeRef: z.string().nullish(),
  properties: z.looseObject({ uuid: uuidSchema }),
});

/** A relation of a write payload. Its relation definition is checked against the model later. */
const writeRelationSchema = z.looseObject({
  status: z.enum(["added", "removed"]),
  relationRef: z.string().nullable(),
  type: z.string(),
  from: uuidSchema,
  to: uuidSchema,
});

/** The body of `POST /elements`: the changed nodes and relations in the element format */
export const writePayloadSchema = z.object({
  nodes: z.array(writeNodeSchema),
  relations: z.array(writeRelationSchema),
});

/**
 * Whether a condition value is empty: an untouched filter control sends `null` or `""`. An empty list is not empty, it
 * matches nothing.
 *
 * @param {unknown} value - The condition value.
 * @returns {boolean} `true` for `null`, `undefined` and `""`.
 */
export function isEmptyFilterValue(value: unknown): boolean {
  return value === null || value === undefined || value === "";
}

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
