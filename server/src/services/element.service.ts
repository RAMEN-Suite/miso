import { QueryResult } from "neo4j-driver";
import Neo4jDriver from "../database/neo4j.js";
import NotFoundError from "../errors/notFound.error.js";
import ValidationError from "../errors/validation.error.js";
import {
  ContentMedium,
  ElementResponse,
  ModelAttribute,
  ModelContext,
  NodeUpdateObject,
  RefResolution,
  WriteResponse,
} from "../models/types.js";
import type { WritePayload } from "../schemas/requestFormats.schema.js";
import { toNeo4jTypes } from "../utils/helper.js";
import {
  findShape,
  getContentMedium,
  getNodeAttributes,
  isEditable,
  resolveClassifierRef,
  validateValue,
} from "../utils/modelHelper.js";
import { MEDIUM_ATTRIBUTES } from "../constants.js";
import { toNodeChanges } from "../utils/nodeUpdate.js";
import {
  parentCountCypher,
  referrerCountCypher,
  StoredGraphRelation,
  StoredNodeRecord,
  storedNodeCypher,
  toElementResponse,
} from "../utils/storedGraph.js";
import { getSystemAttributeNames, stampSystemAttributes, SystemStamp } from "../utils/systemAttributes.js";
import ConfigService from "./config.service.js";
import WriteValidationService from "./writeValidation.service.js";

/* eslint-disable @typescript-eslint/no-unsafe-assignment -- db results can not be typed (only with assertion) which is too cumbersome for now */

/**
 * The `type` the annotations of an annotation shape are stored with.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} shapeRef - The qualified ref of the shape.
 * @returns {string} The type.
 * @throws {ValidationError} If the model has no shape with this ref.
 */
function typeOfShape(context: ModelContext, shapeRef: string): string {
  const type: string | undefined = findShape(context, shapeRef)?.type;

  if (type === undefined) {
    throw new ValidationError(`Unknown annotation shape: ${shapeRef}`);
  }

  return type;
}

export default class ElementService {
  /**
   * Retrieves a Collection or Content with its annotations in the element format: the node first (with fingerprint,
   * `parentCount` and `referrerCount`), then the annotations, their nested annotations and the nodes they refer to, and
   * the relations between them, starting with the `HAS_ANNOTATION` relations from the node. Referenced nodes appear
   * once, however many annotations refer to them; their own annotations are not included.
   *
   * The refs are resolved like on writes (`toElementGraph`): an annotation's shape from its carrier and `type`.
   * Unresolvable data never fails the read: it gets `null` refs and a diagnostic.
   *
   * @param {string} uuid - UUID of the node.
   * @param {object} [options] - Optional filters.
   * @param {string[]} [options.shapes] - Only top-level annotations of these annotation shapes (refs), matched by their
   *   stored `type`. All if omitted.
   * @throws {NotFoundError} If no Collection or Content with the given UUID exists.
   * @throws {ValidationError} If a shape ref is not in the model.
   * @returns {Promise<ElementResponse>} The nodes, relations and diagnostics.
   */
  public async getElement(uuid: string, options: { shapes?: string[] } = {}): Promise<ElementResponse> {
    const context: ModelContext = await ConfigService.getModelContext();
    const types: string[] | null = options.shapes ? options.shapes.map((ref: string) => typeOfShape(context, ref)) : null;

    const nodeQuery: string = `
    MATCH (n:Collection|Content {uuid: $uuid})

    WITH n, ${storedNodeCypher("n")} AS record

    RETURN record {.*, parentCount: ${parentCountCypher("n")}, referrerCount: ${referrerCountCypher("n")}} AS node
    `;

    const annotationsQuery: string = `
    MATCH (n:Collection|Content {uuid: $uuid})-[:HAS_ANNOTATION]->(a:Annotation)
    WHERE $types IS NULL OR a.type IN $types

    // Traverse the HAS_ANNOTATION tree if it exists (it has an unknown depth)
    CALL apoc.path.subgraphAll(a, {
        relationshipFilter: 'HAS_ANNOTATION>',
        nodeFilter: 'Annotation',
        maxLevel: -1
    }) YIELD nodes, relationships

    WITH
        n,
        collect(a) AS topLevel,
        apoc.coll.toSet(apoc.coll.flatten(collect(nodes))) AS annotations,
        apoc.coll.toSet(apoc.coll.flatten(collect(relationships))) AS nested

    // The nodes the annotations refer to (Entity, Collection or Content)
    UNWIND annotations AS annotation
    OPTIONAL MATCH (annotation)-[r:REFERS_TO]->(leaf:Entity|Collection|Content)

    WITH n, topLevel, annotations, nested, collect(DISTINCT leaf) AS leaves, collect(r) AS references

    RETURN
        [x IN annotations + leaves | ${storedNodeCypher("x")}] AS nodes,
        [t IN topLevel | {type: 'HAS_ANNOTATION', from: n.uuid, to: t.uuid}]
            + [rel IN references + nested | {type: type(rel), from: startNode(rel).uuid, to: endNode(rel).uuid}] AS relations
    `;

    const [nodeResult, annotationsResult]: [QueryResult, QueryResult] = await Promise.all([
      Neo4jDriver.runQuery(nodeQuery, { uuid }),
      Neo4jDriver.runQuery(annotationsQuery, { uuid, types }),
    ]);
    const node: StoredNodeRecord | undefined = nodeResult.records[0]?.get("node");

    if (!node) {
      throw new NotFoundError(`No entry with UUID ${uuid} found`);
    }

    const annotations = annotationsResult.records[0];

    // The node comes first: it keeps its counts if an annotation refers back to it, and it decides the shapes of the
    // top-level annotations
    return toElementResponse(
      context,
      [node, ...((annotations?.get("nodes") as StoredNodeRecord[] | undefined) ?? [])],
      (annotations?.get("relations") as StoredGraphRelation[] | undefined) ?? [],
    );
  }

  /**
   * Updates only the given properties of a Collection or Content node (JSON Merge Patch semantics: `null` removes a
   * property). The properties are validated with RAMEN core against the attributes of the node's type, resolved from
   * its labels in the same transaction as the write. A mapped MODIFIED_AT attribute gets the time of the write.
   *
   * @param {string} uuid - UUID of the node.
   * @param {Record<string, unknown>} properties - The changed properties.
   * @param {SystemStamp} stamp - The time and user of the write.
   * @throws {NotFoundError} If no Collection or Content with the given UUID exists.
   * @throws {ValidationError} If the node's type can't be resolved, or a property is no attribute of it, a system
   *   attribute, not editable, the body of a Content (e.g. its `text`) or its value is invalid.
   * @returns {Promise<ElementResponse>} The updated node as the only node.
   */
  public async patchNodeProperties(
    uuid: string,
    properties: Record<string, unknown>,
    stamp: SystemStamp,
  ): Promise<ElementResponse> {
    const context: ModelContext = await ConfigService.getModelContext();

    const labelsQuery: string = `
    MATCH (n:Collection|Content {uuid: $uuid})
    RETURN labels(n) AS nodeLabels
    `;

    const updateQuery: string = `
    MATCH (n:Collection|Content {uuid: $uuid})
    SET n += $properties

    RETURN {
      nodeLabels: labels(n),
      properties: n {.*}
    } AS node
    `;

    // Returning from the callback commits the transaction, throwing rolls it back
    const updatedNode: StoredNodeRecord = await Neo4jDriver.commitOrRollback(async (tx) => {
      const labelsResult: QueryResult = await tx.run(labelsQuery, { uuid });
      const nodeLabels: string[] | undefined = labelsResult.records[0]?.get("nodeLabels");

      if (!nodeLabels) {
        throw new NotFoundError(`No entry with UUID ${uuid} found`);
      }

      const resolution: RefResolution = resolveClassifierRef(context, nodeLabels);

      if (resolution.ref === null) {
        throw new ValidationError(resolution.problem);
      }

      const fields: ModelAttribute[] = getNodeAttributes(context, resolution.ref);
      const medium: ContentMedium | undefined = getContentMedium(context, resolution.ref);
      const mediumAttribute: string | undefined = medium ? MEDIUM_ATTRIBUTES[medium] : undefined;

      // Changing the body alone would move it under its annotations
      if (mediumAttribute !== undefined && mediumAttribute in properties) {
        throw new ValidationError(`"${mediumAttribute}" is changed in the editor, not as a property.`);
      }

      this.validateProperties(context, properties, fields);

      const result: QueryResult = await tx.run(updateQuery, {
        uuid,
        properties: stampSystemAttributes(
          toNeo4jTypes(context, properties, fields),
          getSystemAttributeNames(context, fields),
          "modified",
          stamp,
        ),
      });

      const node: StoredNodeRecord = result.records[0]?.get("node");

      return node;
    });

    return toElementResponse(context, [updatedNode]);
  }

  /**
   * Writes the changed nodes and relations of a graph, validated with the model in the same transaction.
   *
   * @param {WritePayload} payload - The changed nodes (`created`, `modified`, `deleted`) and relations (`added`, `removed`).
   * @param {SystemStamp} stamp - The time and user of the write, for the system attributes.
   * @throws {ValidationError} If the payload references unknown model elements, or the write doesn't match the model.
   * @throws {NotFoundError} If a modified node or the end of an added relation doesn't exist (rolled back).
   * @returns {Promise<WriteResponse>} The warnings of the validation, the annotations deleted as orphans, the new
   *   fingerprints and the time of the write.
   */
  public async write(payload: WritePayload, stamp: SystemStamp): Promise<WriteResponse> {
    const context: ModelContext = await ConfigService.getModelContext();
    const changes: NodeUpdateObject = toNodeChanges(context, payload, stamp);

    return { ...(await new WriteValidationService().write(context, changes)), stampedAt: stamp.now };
  }

  /**
   * Checks changed properties against the attributes of a node.
   *
   * @param {ModelContext} context - The model context.
   * @param {Record<string, unknown>} properties - The changed properties.
   * @param {ModelAttribute[]} fields - The patchable attributes of the node.
   * @throws {ValidationError} If a property is no patchable attribute of the node, not editable (e.g. a system
   *   attribute) or its value is invalid.
   */
  private validateProperties(context: ModelContext, properties: Record<string, unknown>, fields: ModelAttribute[]): void {
    Object.entries(properties).forEach(([name, value]: [string, unknown]) => {
      const entry: ModelAttribute | undefined = fields.find((field) => field.attribute.name === name);

      if (!entry) {
        throw new ValidationError(`"${name}" is not a property of this entry.`);
      }

      if (!isEditable(context, entry)) {
        throw new ValidationError(`"${name}" can not be edited.`);
      }

      const errors: string[] = validateValue(context, entry, value);

      if (errors.length > 0) {
        throw new ValidationError(`"${name}": ${errors.join(" ")}`);
      }
    });
  }
}
