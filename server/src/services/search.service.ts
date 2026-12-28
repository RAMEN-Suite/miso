import { int } from "neo4j-driver";
import Neo4jDriver from "../database/neo4j.js";
import ValidationError from "../errors/validation.error.js";
import { BaseNodeLabel, ElementResponse, FilterTarget, ModelContext, PaginationResult } from "../models/types.js";
import type { SearchQuery } from "../schemas/requestFormats.schema.js";
import { checkTargetField, filterableProperties, labelsOfClassifiers, targetExpression } from "../utils/filter.js";
import { getBaseNodeRef } from "../utils/modelHelper.js";
import { BASE_NODE_LABEL_BY_REF } from "../utils/ramen.js";
import { StoredNodeRecord, storedNodeCypher, toElementResponse } from "../utils/storedGraph.js";
import ConfigService from "./config.service.js";

/* eslint-disable @typescript-eslint/no-unsafe-assignment -- db results can not be typed (only with assertion) which is too cumbersome for now */

/** The property the search matches and sorts by, per searchable base node */
const SEARCHED_PROPERTY: Readonly<Record<Exclude<BaseNodeLabel, "Annotation">, "label" | "text">> = {
  Collection: "label",
  Content: "text",
  Entity: "label",
};

/**
 * The searchable base node of a type.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} classifierRef - Qualified ref of the node type.
 * @returns {Exclude<BaseNodeLabel, "Annotation"> | undefined} Collection, Content or Entity; `undefined` for an unknown
 *   type or an annotation type.
 */
function searchedBaseLabel(context: ModelContext, classifierRef: string): Exclude<BaseNodeLabel, "Annotation"> | undefined {
  const baseLabel: BaseNodeLabel | undefined = context.model.getNode(classifierRef)
    ? BASE_NODE_LABEL_BY_REF[getBaseNodeRef(context, classifierRef) ?? ""]
    : undefined;

  return baseLabel === "Annotation" ? undefined : baseLabel;
}

export default class SearchService {
  /**
   * Searches the nodes of one or several types (refinements included) whose label (Contents: text) contains the search
   * string, case-insensitive, sorted by it or by a property in the requested direction. Nodes without a value of the
   * sort property come last.
   *
   * @param {SearchQuery} query - The node types, search string, sort property and direction and offset pagination.
   * @return {Promise<PaginationResult<ElementResponse>>} A page of the matching nodes in the element format (with
   *   fingerprints), in listing order.
   * @throws {ValidationError} If the model doesn't know a node type, it is no Collection, Content or Entity, or the
   *   types belong to different base nodes.
   * @throws {UnknownFilterFieldError} If the sort property is no attribute of the base node or its refinements.
   */
  public async searchNodes(query: SearchQuery): Promise<PaginationResult<ElementResponse>> {
    const { classifierRefs, limit, order, offset, search, sort } = query;
    const context: ModelContext = await ConfigService.getModelContext();
    const baseLabels = new Set<Exclude<BaseNodeLabel, "Annotation"> | undefined>(
      classifierRefs.map((ref: string) => searchedBaseLabel(context, ref)),
    );
    const [baseLabel] = baseLabels;

    if (baseLabels.has(undefined)) {
      const unknownRefs: string[] = classifierRefs.filter((ref: string) => !searchedBaseLabel(context, ref));

      throw new ValidationError(`No Collection, Content or Entity type has the ref "${unknownRefs.join('", "')}".`);
    }

    if (!baseLabel || baseLabels.size > 1) {
      throw new ValidationError(`The searched types ${classifierRefs.join(", ")} must be of the same base node.`);
    }

    const property: "label" | "text" = SEARCHED_PROPERTY[baseLabel];
    const sortTarget: FilterTarget = { kind: "property", field: sort ?? property };

    // The property name is interpolated, so a requested one must be an attribute of the model
    if (sort !== undefined) {
      checkTargetField(sortTarget, filterableProperties(context, getBaseNodeRef(context, classifierRefs[0]) ?? ""));
    }

    const sortValue: string = targetExpression(sortTarget);
    // Interpolated since Cypher can't parameterize a sort direction; `order` is only ever `asc` or `desc`
    const direction: "ASC" | "DESC" = order === "desc" ? "DESC" : "ASC";
    const baseQuery: string = `
    MATCH (n:${baseLabel})
    WHERE toLower(n.${property}) CONTAINS toLower($search)
    AND any(label IN labels(n) WHERE label IN $nodeLabels)

    WITH n
    ORDER BY ${sortValue} IS NULL, ${sortValue} ${direction}, n.${property} ${direction}, n.uuid
    `;

    const countQuery: string = baseQuery + `RETURN count(n) AS totalRecords`;

    const dataQuery: string =
      baseQuery +
      `
      SKIP $offset
      LIMIT $limit

      RETURN collect(${storedNodeCypher("n")}) AS nodes
    `;

    const queryParams = {
      search,
      nodeLabels: labelsOfClassifiers(context, classifierRefs),
      offset: int(offset),
      limit: int(limit),
    };

    const [countResult, dataResult] = await Promise.all([
      Neo4jDriver.runQuery(countQuery, queryParams),
      Neo4jDriver.runQuery(dataQuery, queryParams),
    ]);

    const totalRecords: number = countResult.records[0]?.get("totalRecords") ?? 0;
    const rawData: StoredNodeRecord[] = dataResult.records[0]?.get("nodes") ?? [];

    return {
      data: toElementResponse(context, rawData),
      pagination: {
        limit,
        order,
        totalRecords,
        offset,
      },
    };
  }
}
