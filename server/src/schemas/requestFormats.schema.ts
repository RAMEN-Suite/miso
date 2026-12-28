import { z } from "zod";

/**
 * Formats of the requests the client sends: hierarchy listings (scope, filters, sort), the node search and writes. The
 * types are inferred from the schemas.
 *
 * Mirrored byte for byte in `client/src/schemas/requestFormats.schema.ts` and
 * `server/src/schemas/requestFormats.schema.ts`. Keep them identical, the pre-commit hook compares them.
 *
 * @packageDocumentation
 */

/**
 * How a single condition compares. Kept deliberately framework-neutral, so a table library on the client is a
 * translation concern and not a wire one.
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
 * What a rule points at. Shared with the sort, so anything filterable is sortable and both resolve through one
 * expression builder on the server. See the schemas of the kinds.
 */
export type FilterTarget = z.infer<typeof filterTargetSchema>;

/**
 * Which set of nodes a hierarchy listing is drawn from. This is the *scope*, not a filter:
 * a {@link FilterSpec} narrows a set, a scope defines it, and the five kinds are mutually
 * exclusive. All of them are served by `POST /hierarchy/query`.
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

/** The query of `GET /search`, see {@linkcode searchQuerySchema} */
export type SearchQuery = z.infer<typeof searchQuerySchema>;

/** What a listing is sorted by: any filter target but the node type, which has no ordering */
export type SortTarget = z.infer<typeof sortTargetSchema>;

/** A write payload: only the nodes and relations that change */
export type WritePayload = z.infer<typeof writePayloadSchema>;

/** Page size of a listing without a valid `limit` */
const DEFAULT_PAGINATION_LIMIT = 50 as const;

/** Largest page size, a larger `limit` is capped */
const MAX_PAGINATION_LIMIT = 1000 as const;

/** Most uuids of a `uuids` scope */
const MAX_SCOPE_UUIDS = 10000 as const;

/** Message of a search without node type */
const MISSING_CLASSIFIER_REFS_MESSAGE = "`classifierRefs` (comma-separated qualified refs of node types) is required.";

/** Comparators whose value is a list rather than a raw value. */
export const LIST_COMPARATORS: readonly FilterComparator[] = ["in", "between"];

/** A uuid: any non-empty string, the stored uuids aren't guaranteed to be RFC 9562 conform */
export const uuidSchema = z.string().min(1);

/**
 * The page size of a listing, also from a query string: forgiving, a missing or invalid value gets the default and a
 * too large one is capped
 */
export const paginationLimitSchema = z.coerce
  .number()
  .int()
  .positive()
  .transform((limit: number) => Math.min(limit, MAX_PAGINATION_LIMIT))
  .catch(DEFAULT_PAGINATION_LIMIT);

/** Which set of nodes a hierarchy listing is drawn from, see {@linkcode HierarchyScope} */
export const hierarchyScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("children"), parentUuid: uuidSchema }),
  z.object({ kind: z.literal("descendants"), ancestorUuid: uuidSchema }),
  z.object({ kind: z.literal("top") }),
  z.object({ kind: z.literal("all") }),
  z.object({ kind: z.literal("uuids"), uuids: z.array(z.string()).max(MAX_SCOPE_UUIDS) }),
]);

/** A node property: `n.<field>`. The only target whose name is interpolated into Cypher, checked against the model. */
const propertyTargetSchema = z.object({ kind: z.literal("property"), field: z.string().min(1) });

/** The node's default value to fulltext-search — `label`, falling back to a `text` preview. */
const distinctTargetSchema = z.object({ kind: z.literal("distinct") });

/**
 * The node's type: an `in` condition over classifier refs matches nodes of these types and their refinements (resolved
 * to labels on the server). Filter only — not a valid sort target.
 */
const classifierTargetSchema = z.object({ kind: z.literal("classifier") });

/** What a rule points at, see {@linkcode FilterTarget} */
export const filterTargetSchema = z.discriminatedUnion("kind", [
  propertyTargetSchema,
  distinctTargetSchema,
  classifierTargetSchema,
]);

/** What a listing is sorted by, see {@linkcode SortTarget} */
export const sortTargetSchema = z.discriminatedUnion("kind", [propertyTargetSchema, distinctTargetSchema]);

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
 * without input are dropped. Whether the comparator and the value fit the target's datatype depends on the model and is
 * checked on the server.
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
export const filterRuleSchema = z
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
 * The query of `GET /search`: the nodes of one or several types (refinements included) whose label (Contents: text)
 * contains the search string, sorted by it or a property, with offset pagination. The values arrive as query strings: only
 * `classifierRefs` is required, the others get their defaults when missing or invalid.
 */
export const searchQuerySchema = z.object({
  /** Qualified refs of the node types to search (comma-separated), refinements included, all of one base node */
  classifierRefs: z
    .string(MISSING_CLASSIFIER_REFS_MESSAGE)
    .transform((value: string) => value.split(",").filter(Boolean))
    .pipe(z.array(z.string()).min(1, MISSING_CLASSIFIER_REFS_MESSAGE)),
  /** The text the node's label (Contents: text) must contain, case-insensitive */
  search: z.string().catch(""),
  /** Name of the property to sort by; the label (Contents: text) if omitted */
  sort: z.string().min(1).optional().catch(undefined),
  /** Direction of the sort */
  order: z.enum(["asc", "desc"]).catch("asc"),
  /** Page size */
  limit: paginationLimitSchema,
  /** Number of results to skip */
  offset: z.coerce.number().int().min(0).catch(0),
});

/** A node of a write payload. Its classifier, shape and property values are checked against the model on the server. */
const writeNodeSchema = z.looseObject({
  status: z.enum(["created", "modified", "deleted"]),
  classifierRef: z.string().nullable(),
  shapeRef: z.string().nullish(),
  properties: z.looseObject({ uuid: uuidSchema }),
  /** Required for `modified` and `deleted` nodes */
  fingerprint: z.string().optional(),
});

/** A relation of a write payload. Its relation definition is checked against the model on the server. */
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
