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
import { getContentMedium, getNodeAttributes, isEditable, resolveClassifierRef, validateValue } from "../utils/modelHelper.js";
import { MEDIUM_ATTRIBUTES } from "../constants.js";
import { toNodeChanges } from "../utils/nodeUpdate.js";
import { StoredNodeRecord, toElementResponse } from "../utils/storedGraph.js";
import { getSystemAttributeNames, stampSystemAttributes, SystemStamp } from "../utils/systemAttributes.js";
import ConfigService from "./config.service.js";
import WriteValidationService from "./writeValidation.service.js";

/* eslint-disable @typescript-eslint/no-unsafe-assignment -- db results can not be typed (only with assertion) which is too cumbersome for now */

export default class ElementService {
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
