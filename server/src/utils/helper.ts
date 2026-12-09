import { Request } from "express";
import { isDuration, isInt, types } from "neo4j-driver";
import { FilterSpec, HierarchyQuery, ModelAttribute, ModelContext } from "../models/types.js";
import { hierarchyQueryBodySchema, parseRequest } from "../schemas/request.schema.js";
import { checkTargetField, coerceFilterSpec } from "./filter.js";
import { getValueType, isList, isRequired } from "./modelHelper.js";
import { isInteger, isObject } from "./propertyType.js";
import NotFoundError from "../errors/notFound.error.js";
import ValidationError from "../errors/validation.error.js";
import { TOOL_URL_MAPPING } from "../constants.js";
import { env } from "../env.js";
import { AttributeValueType } from "./ramen.js";
import { isPlainObject } from "./selector.js";

/** The annotation property that holds the selector */
const SELECTOR_PROPERTY = "selector";

/**
 * Parses the values of `Object` attributes, which `valueToNeo4jType` stores as JSON strings because Neo4j can't store
 * maps as properties. Lists of objects are stored as lists of JSON strings.
 *
 * Only attributes of type `Object` are parsed: a String attribute that happens to hold JSON stays a string.
 *
 * @param {ModelContext} context - The model context.
 * @param {Record<string, unknown>} properties - The node's properties with native values.
 * @param {ModelAttribute[]} fields - The attributes of the node's classifier or shape, matched by name.
 * @returns {Record<string, unknown>} A copy of the properties with the `Object` values parsed.
 */
export function fromStoredObjects(
  context: ModelContext,
  properties: Record<string, unknown>,
  fields: ModelAttribute[],
): Record<string, unknown> {
  const parsed: Record<string, unknown> = { ...properties };

  for (const field of fields) {
    const name: string = field.attribute.name;
    const stored: unknown = parsed[name];

    if (isObject(getValueType(context, field)) && stored !== null && stored !== undefined) {
      parsed[name] = Array.isArray(stored) ? stored.map(parseStoredJson) : parseStoredJson(stored);
    }
  }

  return parsed;
}

/**
 * Parses a selector stored as JSON string. A string that isn't a JSON object is kept, so the selector check reports it.
 *
 * @param {Record<string, unknown>} properties - The node's properties as stored.
 * @returns {Record<string, unknown>} The properties with the selector as object.
 */
export function fromStoredSelector(properties: Record<string, unknown>): Record<string, unknown> {
  const stored: unknown = properties[SELECTOR_PROPERTY];

  if (typeof stored !== "string") {
    return properties;
  }

  try {
    const selector: unknown = JSON.parse(stored);

    return isPlainObject(selector) ? { ...properties, [SELECTOR_PROPERTY]: selector } : properties;
  } catch {
    return properties;
  }
}

/**
 * Resolves the base URL of a per-project external tool from the environment.
 *
 * The tool name is looked up in the `TOOL_URL_MAPPING` whitelist to find the
 * environment variable holding its base URL. Only known tool names resolve, so arbitrary environment
 * variables cannot be probed via the request path. The URL itself is checked at startup.
 *
 * @param {string} toolName - The name of the tool as provided in the request path.
 * @throws {NotFoundError} If the tool name is unknown or no URL is configured for it.
 * @return {string} The configured base URL of the tool.
 */
export function getToolUrl(toolName: string): string {
  if (!Object.prototype.hasOwnProperty.call(TOOL_URL_MAPPING, toolName)) {
    throw new NotFoundError(`Unknown tool: "${toolName}"`);
  }

  const url: string | undefined = env[TOOL_URL_MAPPING[toolName]];

  if (!url) {
    throw new NotFoundError(`No URL is configured for tool "${toolName}"`);
  }

  return url;
}

/**
 * Parses a `POST /hierarchy/query` request into a normalized listing spec.
 *
 * Every hierarchy listing goes through this one endpoint, whatever its scope — see the route for
 * why a read is a POST. Distinct from the node search (`searchQuerySchema`): this uses opaque cursor pagination
 * (not offset/structured cursor) and carries the filter rules the hierarchy view needs.
 *
 * The model context and the property allowlist are passed in rather than read here: they come from the config
 * service, and reading them in this module would make the low-level helpers depend on a service that depends on
 * them.
 *
 * @param {Request} req - The express request object.
 * @param {ModelContext} context - The model context, for the value types of the properties.
 * @param {Map<string, ModelAttribute>} properties - Filterable properties, from `filterableProperties`.
 * @returns {HierarchyQuery} The parsed hierarchy query.
 * @throws {ValidationError} If the body doesn't match {@linkcode hierarchyQueryBodySchema}, or a comparator or a filter
 *   value doesn't fit the datatype of its property.
 * @throws {UnknownFilterFieldError} If a filter or the sort names a property the model does not define.
 */
export function parseHierarchyQuery(
  req: Request,
  context: ModelContext,
  properties: Map<string, ModelAttribute>,
): HierarchyQuery {
  const body = parseRequest(hierarchyQueryBodySchema, req.body ?? {});
  const filters: FilterSpec = coerceFilterSpec(context, body.filters, properties);

  checkTargetField(body.sort, properties);

  return {
    scope: body.scope,
    filters,
    sort: body.sort,
    order: body.order,
    limit: body.limit,
    cursor: body.cursor ?? null,
    properties,
  };
}

/**
 * Parses a stored JSON string. Data that wasn't written by this app (e.g. imported) may hold anything: a value that
 * isn't valid JSON is returned as it is, so one broken property doesn't fail the whole read and the validation reports
 * it as no object instead.
 *
 * @param {unknown} value - The stored value, normally a JSON string.
 * @returns {unknown} The parsed value, or the value as it is if it can't be parsed.
 */
function parseStoredJson(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/**
 * Convert Neo4j Properties back into JavaScript types.
 *
 * Copied from the official Neo4j Graphacademy repo: https://github.com/neo4j-graphacademy/app-nodejs/blob/main/src/utils.js
 * and modiefied.
 *
 * @param {object} properties
 * @return {object}
 */
export function toNativeTypes(properties: object): object {
  return Object.fromEntries(
    Object.entries(properties).map(([key, rawValue]: [string, unknown]): [string, unknown] => {
      const value: unknown = valueToNativeType(rawValue);

      return [key, value];
    }),
  );
}

/**
 * Convert JavaScript types back into Neo4j Properties, using the attributes of the model. This conversion direction
 * uses the attributes since the desired neo4j data type can not always be inferred from the JavaScript type
 * (e.g. integers and floats are both numbers in JavaScript).
 *
 * @param {ModelContext} context - The model context.
 * @param {object} properties - The properties to convert.
 * @param {ModelAttribute[]} fields - The attributes of the node, matched by name.
 * @return {Record<string, unknown>}
 */
export function toNeo4jTypes(context: ModelContext, properties: object, fields: ModelAttribute[]): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(properties).map(([key, rawValue]: [string, unknown]): [string, unknown] => {
      const entry: ModelAttribute | undefined = fields.find((field) => field.attribute.name === key);
      const value: unknown = valueToNeo4jType(context, rawValue, entry);

      return [key, value];
    }),
  );
}

/**
 * Neo4j can't store objects as properties, so a selector is stored as JSON string.
 *
 * @param {Record<string, unknown>} properties - The node's properties with native values.
 * @returns {Record<string, unknown>} The properties with the selector as JSON string.
 */
export function toStoredSelector(properties: Record<string, unknown>): Record<string, unknown> {
  const selector: unknown = properties[SELECTOR_PROPERTY];

  return isPlainObject(selector) ? { ...properties, [SELECTOR_PROPERTY]: JSON.stringify(selector) } : properties;
}

/**
 * Convert an individual value to its JavaScript equivalent.
 *
 * Copied from the official Neo4j Graphacademy repo: https://github.com/neo4j-graphacademy/app-nodejs/blob/main/src/utils.js
 * and modiefied.
 *
 * @param {unknown} value
 * @returns {unknown}
 */
export function valueToNativeType(value: unknown): unknown {
  if (Array.isArray(value)) {
    value = value.map((innerValue) => valueToNativeType(innerValue));
  } else if (isInt(value)) {
    value = value.toNumber();
  } else if (isDuration(value)) {
    value = value.toString();
  } else if (typeof value === "object" && value !== undefined && value !== null) {
    value = toNativeTypes(value);
  }

  return value;
}

/**
 * Convert an individual value to its Neo4j equivalent, using its model attribute. This conversion direction
 * uses the attribute since the desired neo4j data type can not always be inferred from the JavaScript type
 * (e.g. integers and floats are both numbers in JavaScript).
 *
 * Neo4j can't store maps as properties, so the value of an `Object` property is stored as JSON string (parsed again
 * by `fromStoredObjects`).
 *
 * @param {ModelContext} context - The model context.
 * @param {unknown} value - The value to convert.
 * @param {ModelAttribute | undefined} entry - The attribute of the value. Values without one are kept as they are.
 * @param {boolean} [asItem] - The value is one item of a list attribute, not the whole list.
 * @returns {unknown}
 * @throws {ValidationError} If an Integer property gets no whole number.
 */
function valueToNeo4jType(
  context: ModelContext,
  value: unknown,
  entry: ModelAttribute | undefined,
  asItem: boolean = false,
): unknown {
  // TODO: How handle empty string?
  // TODO: This is the case for non-customizable properties (uuid, selector, editor fields etc.). Keep or handle better?
  if (!entry) {
    return value;
  }

  // Items of a list are dropped below when they are empty, so they count as required here
  const required: boolean = asItem || isRequired(entry);
  const valueIsNull: boolean = value === null || value === undefined;

  // This can be applied to all data types - if the value does not exist and is not needed, it doesnt need to be set
  if (valueIsNull && !required) {
    return null;
  }

  // Call function recursively when needed if data type is array
  if (isList(entry) && !asItem) {
    const items: unknown[] = Array.isArray(value) ? value : [];

    if (items.length === 0) {
      if (required) {
        return [];
      } else {
        return null;
      }
    } else {
      return (
        items
          .map((innerValue: unknown) => valueToNeo4jType(context, innerValue, entry, true))
          // This is needed since arrays with null values (e.g. [1, 2, null, 4]) are not allowed as node properties)
          .filter((v: unknown) => v !== null && v !== undefined)
      );
    }
  }

  const valueType: AttributeValueType = getValueType(context, entry);

  if (isInteger(valueType)) {
    if (valueIsNull) {
      if (!required) {
        return null;
      } else {
        return 0;
      }
    } else if (Number.isInteger(value)) {
      return types.Integer.fromValue(value as number);
    } else {
      throw new ValidationError(`Property "${entry.attribute.name}" must be a whole number, got ${JSON.stringify(value)}.`);
    }
  } else if (isObject(valueType)) {
    // Whether it is an object (not a list or a number) is checked by the validation, after reading it back
    return valueIsNull ? null : JSON.stringify(value);
  } else {
    // Everything else is stored as it arrives: floats, strings and booleans map directly, and dates and date times
    // are kept as raw strings (`YYYY-MM-DD`, ISO 8601) instead of Neo4j temporals
    return value;
  }
}
