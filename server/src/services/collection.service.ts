import { QueryResult } from "neo4j-driver";
import Neo4jDriver from "../database/neo4j.js";
import ConfigService from "./config.service.js";
import { parentCountCypher, referrerCountCypher, StoredNodeRecord, toElementResponse } from "../utils/storedGraph.js";
import NotFoundError from "../errors/notFound.error.js";
import { ModelContext, ElementResponse } from "../models/types.js";

/* eslint-disable @typescript-eslint/no-unsafe-assignment -- db results can not be typed (only with assertion) which is too cumbersome for now */

export default class CollectionService {
  /**
   * Retrieves data of a specified collection node.
   *
   * @param {string} uuid - The UUID of the collection node to retrieve.
   * @throws {NotFoundError} If the collection with the specified UUID is not found.
   * @return {Promise<ElementResponse>} The collection (with its `parentCount` and `referrerCount`) as the only node.
   */
  public async getCollection(uuid: string): Promise<ElementResponse> {
    const query: string = `
    MATCH (c:Collection {uuid: $uuid})

    RETURN {
        nodeLabels: labels(c),
        properties: c {.*},
        parentCount: ${parentCountCypher("c")},
        referrerCount: ${referrerCountCypher("c")}
    } AS collection
    `;

    const [result, context]: [QueryResult, ModelContext] = await Promise.all([
      Neo4jDriver.runQuery(query, { uuid }),
      ConfigService.getModelContext(),
    ]);
    const rawCollection: StoredNodeRecord | undefined = result.records[0]?.get("collection");

    if (!rawCollection) {
      throw new NotFoundError(`Collection with UUID ${uuid} not found`);
    }

    return toElementResponse(context, [rawCollection]);
  }
}
