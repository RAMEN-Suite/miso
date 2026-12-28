import ValidationError from "../errors/validation.error.js";
import logger from "../logger.js";
import UnknownFilterFieldError from "../errors/unknownFilterField.error.js";
import {
  FilterComparator,
  FilterCondition,
  FilterRule,
  FilterSpec,
  FilterTarget,
  ModelAttribute,
  ModelContext,
} from "../models/types.js";
import { isEmptyFilterValue, LIST_COMPARATORS } from "../schemas/requestFormats.schema.js";
import { BASE_NODE_REF, AttributeValueType } from "./ramen.js";
import { getNodeAttributes, getOptions, getRefinements, getValueType, isList } from "./modelHelper.js";
import { isBoolean, isDate, isNumeric, isString } from "./propertyType.js";

/** What a filter compares against: the value type of a single value, or a list */
type FilterValueType = AttributeValueType | "Array";

/**
 * How a target is compared: its value type, the value type of the items for lists (filter values are items) and, for
 * enums, the allowed values. `distinct` has no attribute in the model, so it compares as a plain `String`.
 */
interface Comparison {
  valueType: FilterValueType;
  itemType: AttributeValueType;
  options?: string[] | number[];
}

/**
 * Max characters of a Content's text used as its `distinct` value. Bounds the sort key (and
 * therefore the cursor size) and what the search box matches against; the payload is never truncated.
 */
export const SORT_KEY_MAX_LENGTH: number = 500;

/**
 * Which comparators make sense for which datatype. Not cosmetic: `dateBefore` on a number would make
 * Neo4j throw, so an impossible combination has to be a 400 here rather than a 500 later.
 */
const COMPARATORS_BY_DATATYPE: Record<FilterValueType, FilterComparator[]> = {
  String: ["contains", "notContains", "startsWith", "endsWith", "equals", "notEquals", "in", "isEmpty", "isNotEmpty"],
  Integer: ["equals", "notEquals", "lt", "lte", "gt", "gte", "between", "in", "isEmpty", "isNotEmpty"],
  Float: ["equals", "notEquals", "lt", "lte", "gt", "gte", "between", "in", "isEmpty", "isNotEmpty"],
  Boolean: ["equals", "notEquals", "isEmpty", "isNotEmpty"],
  Date: ["dateIs", "dateBefore", "dateAfter", "between", "isEmpty", "isNotEmpty"],
  DateTime: ["dateIs", "dateBefore", "dateAfter", "between", "isEmpty", "isNotEmpty"],
  Array: ["in", "isEmpty", "isNotEmpty"],
  Object: ["isEmpty", "isNotEmpty"],
};

/**
 * Comparators allowed on a property that declares `options` — a closed set of values. Substring and
 * ordering comparators are meaningless there: the only sensible question about an enum is which of
 * its members a node carries.
 */
const ENUM_COMPARATORS: FilterComparator[] = ["equals", "notEquals", "in", "isEmpty", "isNotEmpty"];

/** Comparators that ignore their value entirely. */
const VALUELESS_COMPARATORS: FilterComparator[] = ["isEmpty", "isNotEmpty"];

/**
 * Extracts the node properties that can be used as filter or sort fields: the attributes of a base node (by default the
 * Collection) and of all its refinements. Of several attributes with the same name, the first one decides how it is
 * compared.
 *
 * Acts as an injection allowlist: Since Cypher cannot parameterize a property name, the name must be
 * injected directly into the query. Nothing outside this map ever reaches {@link targetExpression},
 * so unwanted cypher errors are impossible.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} [baseNodeRef] - Qualified ref of the base node, the Collection if omitted.
 * @returns {Map<string, ModelAttribute>} Property name -> its attribute, not just the field name.
 */
export function filterableProperties(
  context: ModelContext,
  baseNodeRef: string = BASE_NODE_REF.Collection,
): Map<string, ModelAttribute> {
  const attributes: ModelAttribute[] = [
    ...getNodeAttributes(context, baseNodeRef),
    ...getRefinements(context, baseNodeRef).flatMap(({ ref }) => getNodeAttributes(context, ref, true)),
  ];

  const properties = new Map<string, ModelAttribute>();

  attributes.forEach((entry: ModelAttribute) => {
    if (!properties.has(entry.attribute.name)) {
      properties.set(entry.attribute.name, entry);
    }
  });

  return properties;
}

/**
 * Checks the field of a filter/sort target against the allowlist.
 *
 * Used for every rule **and** for the sort. A `property` target that skips this function is an injection hole.
 *
 * @param {FilterTarget} target - The target, its shape checked by the request schema.
 * @param {Map<string, ModelAttribute>} properties - The allowlist from {@link filterableProperties}.
 * @throws {UnknownFilterFieldError} If a property is not defined in the model.
 */
export function checkTargetField(target: FilterTarget, properties: Map<string, ModelAttribute>): void {
  if (target.kind === "property" && !properties.has(target.field)) {
    throw new UnknownFilterFieldError(target.field);
  }
}

/**
 * How a scalar target compares. `classifier` never gets here — it is a set, handled on its own path in
 * {@link coerceFilterSpec} and {@link buildFilterCypher}.
 *
 * @param {ModelContext} context - The model context.
 * @param {FilterTarget} target - A validated target.
 * @param {Map<string, ModelAttribute>} properties - The allowlist.
 * @returns {Comparison} The comparison of the target's attribute, or a plain string comparison if it has none.
 */
function comparisonOf(context: ModelContext, target: FilterTarget, properties: Map<string, ModelAttribute>): Comparison {
  if (target.kind === "classifier") {
    throw new ValidationError("Node types have no datatype.");
  }

  // `distinct` is `label` or a slice of `text` -> always a string
  const entry: ModelAttribute | undefined = target.kind === "property" ? properties.get(target.field) : undefined;

  if (!entry) {
    return { valueType: "String", itemType: "String" };
  } else {
    const itemType: AttributeValueType = getValueType(context, entry);

    return {
      valueType: isList(entry) ? "Array" : itemType,
      itemType,
      options: getOptions(context, entry),
    };
  }
}

/**
 * Coerces one JSON value into what the driver should send, and rejects values that cannot represent
 * the datatype.
 *
 * Numbers stay JS numbers — Cypher compares INTEGER and FLOAT without complaint. Temporals are
 * normalized to the string form they are stored in (`YYYY-MM-DD`, ISO 8601). These forms are
 * fixed-width, so comparing them as strings orders them chronologically.
 *
 * @param {unknown} value - The raw value.
 * @param {AttributeValueType} valueType - The value type to coerce to (the item type for lists).
 * @returns {string | number | boolean} The coerced value.
 * @throws {ValidationError} If the value cannot represent the datatype.
 */
function coerceValue(value: unknown, valueType: AttributeValueType): string | number | boolean {
  if (isString(valueType)) {
    if (typeof value !== "string") {
      throw new ValidationError(`Expected a string value, got ${typeof value}.`);
    }

    return value;
  }

  if (isBoolean(valueType)) {
    if (typeof value !== "boolean") {
      throw new ValidationError(`Expected a boolean value, got ${typeof value}.`);
    }

    return value;
  }

  if (isNumeric(valueType)) {
    const parsed: number = Number(value);

    if (Number.isNaN(parsed)) {
      throw new ValidationError(`Expected a numeric value, got "${String(value)}".`);
    }

    return parsed;
  }

  const parsed: Date = new Date(value as string | number);

  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError(`Expected a date value, got "${String(value)}".`);
  }

  const iso: string = parsed.toISOString();

  if (isDate(valueType)) {
    return iso.slice(0, 10);
  } else {
    return iso;
  }
}

/**
 * Checks the conditions of one rule targeted on a node property (e.g. `status`) against its datatype, and coerces
 * their values.
 *
 * Conditions with no user input are dropped — an untouched control contributes `null` or `""`, and
 * turning that into a predicate would filter everything away. An **empty array is not empty input**:
 * `in` with `[]` means "match nothing", which is what deselecting every label should do.
 *
 * A property declaring `options` is a closed set: only {@link ENUM_COMPARATORS} apply, and every
 * value has to be one of the declared members — otherwise a filter can silently match nothing.
 *
 * @param {FilterCondition[]} rawConditions - The rule's conditions, their shape checked by the request schema.
 * @param {Comparison} comparison - How the target compares.
 * @returns {FilterCondition[]} The coerced, pruned conditions.
 * @throws {ValidationError} If a comparator does not fit the datatype, or a value can't represent the datatype or is
 *   not a declared option.
 */
function coercePropertyConditions(rawConditions: FilterCondition[], comparison: Comparison): FilterCondition[] {
  const { valueType, itemType, options } = comparison;
  const supported: FilterComparator[] = COMPARATORS_BY_DATATYPE[valueType];

  const allowed: FilterComparator[] = options?.length
    ? supported.filter((comparator) => ENUM_COMPARATORS.includes(comparator))
    : supported;

  const conditions: FilterCondition[] = [];

  rawConditions.forEach(({ comparator, value }: FilterCondition) => {
    if (!allowed.includes(comparator)) {
      throw new ValidationError(`Comparator "${comparator}" cannot be used on a ${valueType} value.`);
    }

    if (VALUELESS_COMPARATORS.includes(comparator)) {
      conditions.push({ comparator, value: null });

      return;
    }

    if (isEmptyFilterValue(value)) {
      return;
    }

    if (LIST_COMPARATORS.includes(comparator) && Array.isArray(value)) {
      conditions.push({
        comparator,
        value: value.map((entry: unknown) => assertOption(coerceValue(entry, itemType), options)),
      });
    } else {
      conditions.push({ comparator, value: assertOption(coerceValue(value, itemType), options) });
    }
  });

  return conditions;
}

/**
 * Checks a coerced value against a property's declared value options if it is an enum-like data type.
 *
 * Compared as strings, since JSON does not distinguish `1` from `"1"` reliably enough to reject a
 * value on that basis alone.
 *
 * @param {string | number | boolean} value - The coerced value.
 * @param {(string | number)[] | undefined} options - The declared members, if any.
 * @returns {string | number | boolean} The value, unchanged.
 * @throws {ValidationError} If the property declares options and the value is not one of them.
 */
function assertOption(value: string | number | boolean, options?: string[] | number[]): string | number | boolean {
  const members: (string | number)[] = options ?? [];

  if (members.length > 0 && !members.some((option: string | number) => option.toString() === value.toString())) {
    throw new ValidationError(`"${value.toString()}" is not one of the allowed values (${members.join(", ")}).`);
  }

  return value;
}

/**
 * Checks the filter rules of a request against the model and coerces their values. Rules left without conditions
 * disappear, so the default query (empty search box) is a genuine no-op rather than a predicate.
 *
 * @param {ModelContext} context - The model context, for the value types of the properties.
 * @param {FilterSpec} rawRules - The rules, their shape checked by the request schema.
 * @param {Map<string, ModelAttribute>} properties - The allowlist from {@link filterableProperties}.
 * @returns {FilterSpec} The checked, coerced and pruned rules.
 * @throws {ValidationError} If a comparator or a value does not fit its datatype.
 * @throws {UnknownFilterFieldError} If a rule names a property the model does not define.
 */
export function coerceFilterSpec(
  context: ModelContext,
  rawRules: FilterSpec,
  properties: Map<string, ModelAttribute>,
): FilterSpec {
  const rules: FilterSpec = [];

  rawRules.forEach(({ target, operator, conditions: rawConditions }: FilterRule) => {
    checkTargetField(target, properties);

    // A set of node types is matched as a set, not compared as a scalar, so it never enters the datatype
    // machinery: one comparator, one Cypher fragment
    let conditions: FilterCondition[];

    if (target.kind === "classifier") {
      conditions = pruneClassifierConditions(context, rawConditions);
    } else {
      conditions = coercePropertyConditions(rawConditions, comparisonOf(context, target, properties));
    }

    if (conditions.length > 0) {
      rules.push({ target, operator, conditions });
    }
  });

  return rules;
}

/**
 * Drops the refs the model doesn't know from the conditions of a `classifier` rule, which only ever means "is of one
 * of these node types". The unknown refs (e.g. a smart view saved against an older model) are logged, so a stale view
 * still lists the types that exist. An empty list matches nothing, like deselecting every type.
 *
 * @param {ModelContext} context - The model context.
 * @param {FilterCondition[]} rawConditions - The rule's conditions, `in` over classifier refs as checked by the request
 *   schema.
 * @returns {FilterCondition[]} The conditions with the known classifier refs.
 */
function pruneClassifierConditions(context: ModelContext, rawConditions: FilterCondition[]): FilterCondition[] {
  return rawConditions.map(({ value }: FilterCondition) => {
    const refs: string[] = value as string[];
    const unknownRefs: string[] = refs.filter((ref) => !context.model.getNode(ref));

    if (unknownRefs.length > 0) {
      logger.warn(`Filter on node types the model doesn't know, ignored: ${unknownRefs.join(", ")}`);
    }

    return { comparator: "in", value: refs.filter((ref) => !unknownRefs.includes(ref)) };
  });
}

/**
 * The labels that identify nodes of the given types: the names of the types and of all their refinements. Refinements
 * are included, since a node is stored with the name of its own type (older data only with that one besides the base
 * label), and a filter on a type should also find its refinements.
 *
 * @param {ModelContext} context - The model context.
 * @param {string[]} classifierRefs - Qualified refs of the node types.
 * @returns {string[]} The labels.
 */
export function labelsOfClassifiers(context: ModelContext, classifierRefs: string[]): string[] {
  const labels = new Set<string>();

  for (const classifier of context.config.model.classifiers) {
    if (classifier.kind !== "Node") {
      continue;
    }

    const lineage = context.model.getNodeLineage(`${classifier.modelId}:${classifier.id}`);

    if (lineage.some((item) => classifierRefs.includes(`${item.modelId}:${item.nodeId}`))) {
      labels.add(classifier.name);
    }
  }

  return [...labels];
}

/**
 * Creates the Cypher statement that determines a key for further sorting or filtering operations.
 *
 * @param {FilterTarget} target - A validated target that has been through {@link checkTargetField}.
 * @returns {string} - A Cypher expression.
 * @throws {ValidationError} If the target has no scalar value (`classifier`).
 * @example
 * // Passing a node's "status" property as sort value or filtering rule:
 * {
 *   kind: "property",
 *   field: "status"
 * }
 *
 * // returns:
 * `n.status`
 */
export function targetExpression(target: FilterTarget): string {
  if (target.kind === "distinct") {
    return `coalesce(n.label, left(n.text, $previewLength), '')`;
  }

  if (target.kind === "property") {
    return `n.\`${target.field}\``;
  }

  throw new ValidationError("Node types have no scalar value.");
}

/**
 * Builds the Cypher predicate for *one* condition of a rule.
 *
 * Note on Null semantics: a condition on a property only ever matches nodes that **carry** that property.
 * This holds for negative comparators too — `status notEquals "draft"` returns non-draft letters, not
 * every node in the graph that has no status. Filtering is meant to narrow a listing down to a
 * subset, and nodes that cannot answer the question at all would only pollute it.
 * Cypher gives this for free: `n.property <> 'value'` is `null` for a missing property, hence false. Use the
 * `isEmpty` comparator when the nodes *without* a value should be displayed.
 *
 * @param {string} expression - The left-hand side from {@link targetExpression}.
 * @param {FilterValueType} valueType - The value type of the property being compared.
 * @param {FilterCondition} condition - The condition.
 * @param {string} name - The parameter name the value is bound under.
 * @returns {string} A Cypher boolean expression.
 */
function conditionCypher(expression: string, valueType: FilterValueType, condition: FilterCondition, name: string): string {
  const predicate: string = buildPredicate({
    comparator: condition.comparator,
    lhs: expression,
    rhs: `$${name}`,
    name,
    valueType,
  });

  return `(${predicate})`;
}

/**
 * Builds the Cypher check for a stored value that counts as "no value" although it exists.
 * Only text (`''`) and lists (`[]`) have one: comparing `''` against a number would compare across types.
 * @param {string} lhs - The node value.
 * @param {FilterValueType} valueType - The value type of the property.
 * @returns {string | null} A parenthesized Cypher boolean expression, or `null` if the type has no blank value.
 */
function blankValueCypher(lhs: string, valueType: FilterValueType): string | null {
  if (valueType === "String") {
    return `(${lhs} = '')`;
  } else if (valueType === "Array") {
    return `(size(${lhs}) = 0)`;
  } else {
    return null;
  }
}

/**
 * Builds the bare comparison Cypher predicate, value against value.
 *
 * Four cases need special treatment:
 *
 * - The substring comparators lower-case both sides.
 * - `between` reads its two bounds out of a single list parameter, so it needs the bare `name`
 *   instead of the ready-made `rhs`.
 * - `in` on a list matches if any item is one of the values.
 * - `isEmpty`/`isNotEmpty` also treat a blank value as "no value" (see {@link blankValueCypher}).
 *
 * @param {object} params - The prepared fragments of the comparison.
 * @param {FilterComparator} params.comparator - The comparator to render.
 * @param {string} params.lhs - The left-hand side (= the node value).
 * @param {string} params.rhs - The parameter reference.
 * @param {string} params.name - The bare parameter name, for the list comparators.
 * @param {FilterValueType} params.valueType - The value type of the property being compared.
 * @returns {string} A Cypher boolean expression.
 * @throws {ValidationError} If the comparator is not one this function can render.
 */
function buildPredicate(params: {
  comparator: FilterComparator;
  lhs: string;
  rhs: string;
  name: string;
  valueType: FilterValueType;
}): string {
  const { comparator, lhs, rhs, name, valueType } = params;
  const blank: string | null = blankValueCypher(lhs, valueType);

  switch (comparator) {
    case "contains":
      return `toLower(${lhs}) CONTAINS toLower(${rhs})`;
    case "notContains":
      return `NOT toLower(${lhs}) CONTAINS toLower(${rhs})`;
    case "startsWith":
      return `toLower(${lhs}) STARTS WITH toLower(${rhs})`;
    case "endsWith":
      return `toLower(${lhs}) ENDS WITH toLower(${rhs})`;
    case "equals":
    case "dateIs":
      return `${lhs} = ${rhs}`;
    case "notEquals":
      return `${lhs} <> ${rhs}`;
    case "lt":
    case "dateBefore":
      return `${lhs} < ${rhs}`;
    case "lte":
      return `${lhs} <= ${rhs}`;
    case "gt":
    case "dateAfter":
      return `${lhs} > ${rhs}`;
    case "gte":
      return `${lhs} >= ${rhs}`;
    case "between":
      return `${lhs} >= $${name}[0] AND ${lhs} <= $${name}[1]`;
    case "in":
      return valueType === "Array" ? `any(item IN ${lhs} WHERE item IN $${name})` : `${lhs} IN $${name}`;
    case "isEmpty":
      return blank === null ? `${lhs} IS NULL` : `${lhs} IS NULL OR ${blank}`;
    case "isNotEmpty":
      return blank === null ? `${lhs} IS NOT NULL` : `${lhs} IS NOT NULL AND NOT ${blank}`;
    default:
      throw new ValidationError(`Unsupported comparator "${String(comparator)}".`);
  }
}

/**
 * Builds the WHERE body for a cypher query that needs filtering.
 *
 * Rules are ANDed with each other; the conditions inside a rule are joined by that rule's operator.
 * Values are always parameters — only the property name is interpolated, and only after
 * {@link checkTargetField} has checked it against the allowlist.
 *
 * @param {ModelContext} context - The model context, for the value types of the properties.
 * @param {FilterSpec} spec - The validated filter rules.
 * @param {Map<string, ModelAttribute>} properties - The allowlist, for datatype lookup.
 * @returns {{ clause: string; params: Record<string, unknown> }} A full Cypher predicate (or `"true"` when
 *   there is nothing to filter) and the parameters it refers to.
 */
export function buildFilterCypher(
  context: ModelContext,
  spec: FilterSpec,
  properties: Map<string, ModelAttribute>,
): { clause: string; params: Record<string, unknown> } {
  const params: Record<string, unknown> = {};
  const clauses: string[] = [];

  let paramIndex: number = 0;

  spec.forEach((rule: FilterRule) => {
    const predicates: string[] = rule.conditions.map((condition: FilterCondition) => {
      const name: string = `f${paramIndex++}`;

      // Filtering by node type is a special case: the types are matched by the labels of their nodes, not by a property
      if (rule.target.kind === "classifier") {
        params[name] = labelsOfClassifiers(context, condition.value as string[]);

        return `(size(apoc.coll.intersection($${name}, labels(n))) > 0)`;
      }

      params[name] = condition.value;

      return conditionCypher(
        targetExpression(rule.target),
        comparisonOf(context, rule.target, properties).valueType,
        condition,
        name,
      );
    });

    if (predicates.length > 0) {
      clauses.push(`(${predicates.join(rule.operator === "or" ? " OR " : " AND ")})`);
    }
  });

  return {
    clause: clauses.length > 0 ? clauses.join("\n      AND ") : "true",
    params,
  };
}
