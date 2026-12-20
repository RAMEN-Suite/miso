import { int, QueryResult } from "neo4j-driver";
import Neo4jDriver from "../database/neo4j.js";
import { orderDirection } from "../utils/cypher.js";
import { valueToNativeType } from "../utils/helper.js";
import { parentCountCypher, StoredGraphRelation, StoredNodeRecord, toElementResponse } from "../utils/storedGraph.js";
import { baseNodePattern } from "../utils/ramen.js";
import { CURSOR_VERSION, encodeCursor, HierarchyCursor } from "../utils/cursor.js";
import { orphanedAnnotationsCypher, orphanedDescendantsCypher } from "../utils/nodeUpdate.js";
import ConfigService from "./config.service.js";
import WriteValidationService from "./writeValidation.service.js";
import { buildFilterCypher, SORT_KEY_MAX_LENGTH, targetExpression } from "../utils/filter.js";
import {
  DeleteResponse,
  ElementDiagnostic,
  ElementResponse,
  FilterSpec,
  FilterTarget,
  HierarchyScope,
  PaginationResult,
  ModelAttribute,
  ModelContext,
} from "../models/types.js";

/* eslint-disable @typescript-eslint/no-unsafe-assignment -- db results can not be typed (only with assertion) which is too cumbersome for now */

export interface HierarchyListOptions {
  filters: FilterSpec;
  sort: FilterTarget;
  order: "asc" | "desc";
  limit: number;
  cursor: HierarchyCursor | null;
  /** Signature of the active scope + sort + filter spec, stamped into the produced nextCursor. */
  signature: string;
  /** Property allowlist from the model's attributes, already used to validate `filters` and `sort`. */
  properties: Map<string, ModelAttribute>;
  /** The model context, for the value types of the allowlisted properties */
  context: ModelContext;
}

/**
 * Service for reading and validating the Collection/Content hierarchy.
 */
export default class HierarchyService {
  /**
   * Retrieves the ancestry of a `Content` or `Collection` node with the given UUID: the node itself, the Collections
   * above it via outgoing `PART_OF` relationships, and these relationships. Every path from the node along the
   * relations up to a node without a parent in the response is one ancestry (used for breadcrumbs and navigation).
   * Only paths that end at a top-level Collection (no parent, not referred to) are included.
   *
   * @param {string} uuid - The UUID of the node to retrieve the ancestry for.
   * @return {Promise<ElementResponse>} The nodes and `PART_OF` relations of all ancestries. Empty if the node doesn't
   * exist; only the node itself if it is at the top level.
   */
  public async getAncestry(uuid: string): Promise<ElementResponse> {
    // TODO: maxLevel 50 should be enough, but change maybe?
    const query: string = `
      MATCH (c:Collection|Content {uuid: $uuid})

      CALL apoc.path.expandConfig(c, {
            relationshipFilter: 'PART_OF>',
            labelFilter: 'Collection',
            maxLevel: 50,
            uniqueness: 'NODE_PATH'
        }) YIELD path

      WITH path, last(nodes(path)) AS topNode

      // Keep only "longest paths" (which have Collections)
      WHERE
          NOT (topNode)-[:PART_OF]->() AND
          NOT ()-[:REFERS_TO]->(topNode)

      WITH
          apoc.coll.toSet(apoc.coll.flatten(collect(nodes(path)))) AS pathNodes,
          apoc.coll.toSet(apoc.coll.flatten(collect(relationships(path)))) AS pathRelations

      RETURN
          [n IN pathNodes | {nodeLabels: labels(n), properties: n {.*}}] AS nodes,
          [r IN pathRelations | {type: type(r), from: startNode(r).uuid, to: endNode(r).uuid}] AS relations
      `;

    const [result, context]: [QueryResult, ModelContext] = await Promise.all([
      Neo4jDriver.runQuery(query, { uuid }),
      ConfigService.getModelContext(),
    ]);
    const record = result.records[0];

    return toElementResponse(
      context,
      (record?.get("nodes") ?? []) as StoredNodeRecord[],
      (record?.get("relations") ?? []) as StoredGraphRelation[],
    );
  }

  /**
   * Builds the Cypher that establishes `n` — the set of nodes the listing is drawn from.
   *
   * Used in the cypher query to fetch hierarchy nodes (Collection or Content), based on different scopes
   *
   * @param {HierarchyScope} scope - The scope to build the match for.
   * @returns {string} A Cypher fragment binding `n`.
   */
  private scopeMatchClause(scope: HierarchyScope): string {
    switch (scope.kind) {
      case "children": {
        return `MATCH (parent:Collection {uuid: $parentUuid})<-[:PART_OF]-(n:Collection|Content)`;
      }
      case "descendants": {
        return `MATCH (ancestor:Collection {uuid: $ancestorUuid})<-[:PART_OF*1..]-(n:Collection|Content)
                WHERE n <> ancestor
                WITH DISTINCT n`;
      }
      case "top": {
        return `MATCH (n:Collection|Content) WHERE NOT EXISTS { ()<-[:PART_OF]-(n) }`;
      }
      case "all": {
        return `MATCH (n:Collection|Content)`;
      }
      case "uuids": {
        return `UNWIND $uuids AS scopeUuid
                MATCH (n:Collection|Content {uuid: scopeUuid})
                WITH DISTINCT n`;
      }
    }
  }

  /**
   * Retrieves a paginated page of a hierarchy listing. What is listed is decided by the
   * {@link HierarchyScope}: a Collection's direct children or all of its descendants, the top of the
   * hierarchy, every node of the hierarchy, or an explicit set of uuids (a client-side tag, whose
   * nodes may sit anywhere in the graph).
   *
   * Everything but the scope is identical across all of them: Collections always sort before
   * Contents (Finder-style); within each group the nodes sort by the requested target (the distinct
   * property by default; nodes without a value last), tie-broken by uuid; pagination is keyset (cursor) based.
   *
   * @param {HierarchyScope} scope - Which set of nodes to list.
   * @param {HierarchyListOptions} options - Filter, sort, limit and cursor parameters.
   * @return {Promise<PaginationResult<ElementResponse>>} A page of nodes (in listing order, with their `parentCount`, no
   * relations) plus pagination info.
   */
  public async listNodes(scope: HierarchyScope, options: HierarchyListOptions): Promise<PaginationResult<ElementResponse>> {
    const { filters, sort, order, limit, cursor, signature, properties, context } = options;

    // An empty uuid scope can only ever yield an empty page -> skip db query
    if (scope.kind === "uuids" && scope.uuids.length === 0) {
      return {
        data: { nodes: [], relations: [], diagnostics: [] },
        pagination: { limit, order, totalRecords: 0, nextCursor: null },
      };
    }

    const op: "<" | ">" = orderDirection(order);
    const sortValue: string = targetExpression(sort);
    const scopeMatch: string = this.scopeMatchClause(scope);

    const { clause: filterClause, params: filterParams } = buildFilterCypher(context, filters, properties);

    // Group rank + sort value, then the rules
    const baseQuery: string = `
    ${scopeMatch}

    WITH n,
         CASE WHEN n:Collection THEN 0 ELSE 1 END AS groupRank,
         ${sortValue} AS sortValue

    WHERE
      ${filterClause}
    `;

    const countQuery: string = baseQuery + `\nRETURN count(n) AS totalRecords`;

    // Keyset: strictly-later group, or same group and later in (value, uuid). Nodes without a value come last in
    // both orders, since comparing with null is never true
    const keysetCondition: string = cursor
      ? `AND (groupRank > $cursorGroup
             OR (groupRank = $cursorGroup
                 AND CASE WHEN $cursorValue IS NULL
                       THEN sortValue IS NULL AND n.uuid ${op} $cursorUuid
                       ELSE sortValue IS NULL
                            OR sortValue ${op} $cursorValue
                            OR (sortValue = $cursorValue AND n.uuid ${op} $cursorUuid)
                     END))`
      : "";

    const dataQuery: string =
      baseQuery +
      keysetCondition +
      `
      ORDER BY groupRank ASC, sortValue IS NULL ASC, sortValue ${order}, n.uuid ${order}
      LIMIT $limit

      RETURN collect({
          node: { nodeLabels: labels(n), properties: n {.*}, parentCount: ${parentCountCypher("n")} },
          groupRank: groupRank,
          sortValue: sortValue
      }) AS children
    `;

    const queryParams = {
      ...(scope.kind === "children" && { parentUuid: scope.parentUuid }),
      ...(scope.kind === "descendants" && { ancestorUuid: scope.ancestorUuid }),
      ...(scope.kind === "uuids" && { uuids: scope.uuids }),
      ...filterParams,
      previewLength: int(SORT_KEY_MAX_LENGTH),
      limit: int(limit + 1),
      ...(cursor && {
        cursorGroup: int(cursor.g),
        cursorValue: cursor.k[0],
        cursorUuid: cursor.u,
      }),
    };

    const [countResult, dataResult] = await Promise.all([
      Neo4jDriver.runQuery(countQuery, queryParams),
      Neo4jDriver.runQuery(dataQuery, queryParams),
    ]);

    const totalRecords: number = countResult.records[0]?.get("totalRecords") ?? 0;
    const rawChildren: {
      node: { nodeLabels: string[]; properties: { uuid: string; [key: string]: unknown }; parentCount: unknown };
      groupRank: number;
      sortValue: unknown;
    }[] = dataResult.records[0]?.get("children") ?? [];

    const hasMore: boolean = rawChildren.length > limit;
    const pageRows = hasMore ? rawChildren.slice(0, limit) : rawChildren;

    const data: ElementResponse = toElementResponse(
      context,
      pageRows.map((row) => row.node),
    );

    let nextCursor: string | null = null;

    if (hasMore && pageRows.length > 0) {
      const last = pageRows[pageRows.length - 1];

      const cursorObject: HierarchyCursor = {
        v: CURSOR_VERSION,
        g: last.groupRank,
        k: [valueToNativeType(last.sortValue) as HierarchyCursor["k"][number]],
        u: last.node.properties.uuid,
        s: signature,
      };

      nextCursor = encodeCursor(cursorObject);
    }

    return {
      data,
      pagination: {
        limit,
        order,
        totalRecords,
        nextCursor,
      },
    };
  }

  /**
   * Deletes nodes in one transaction, together with their whole PART_OF subtree (descendant Collections and Contents)
   * and their annotations. Descendants and annotations with another owner outside the deletion are kept.
   * Unknown UUIDs are skipped instead of failing the batch, since a node may already be gone together with a deleted
   * parent (e.g. a Collection and its Content both selected in a tag listing).
   *
   * The remaining neighbours are validated like after any other write, e.g. an annotation that loses the only node it
   * must refer to.
   *
   * @param {ModelContext} context - The model context.
   * @param {string[]} uuids - The UUIDs of the nodes to delete.
   * @returns {Promise<DeleteResponse>} The deleted Collections and Contents and the warnings of the neighbours.
   * @throws {ValidationError} If a neighbour has errors after the delete (rolled back).
   */
  public async deleteNodes(context: ModelContext, uuids: string[]): Promise<DeleteResponse> {
    const query: string = `
      MATCH (root:Collection|Content)
      WHERE root.uuid IN $uuids
      WITH collect(root) AS roots
      ${orphanedDescendantsCypher("roots", "descendants", {
        relationType: "PART_OF",
        direction: "incoming",
        labelFilter: "+Collection|+Content",
      })}

      WITH roots + [n IN descendants WHERE NOT n IN roots] AS hierarchyNodes
      ${orphanedAnnotationsCypher("hierarchyNodes", "annotations")}
      WITH hierarchyNodes, hierarchyNodes + annotations AS removed

      CALL (removed) {
        UNWIND removed AS r
        MATCH (r)--${baseNodePattern("neighbour")}
        WHERE NOT neighbour IN removed

        RETURN collect(DISTINCT neighbour.uuid) AS neighbours
      }

      WITH removed, neighbours, [n IN hierarchyNodes | n.uuid] AS deleted
      FOREACH (node IN removed | DETACH DELETE node)

      RETURN deleted, neighbours
      `;

    // Returning from the callback commits the transaction, throwing rolls it back
    return Neo4jDriver.commitOrRollback(async (tx) => {
      const result: QueryResult = await tx.run(query, { uuids });
      const deleted: string[] = result.records[0]?.get("deleted") ?? [];
      const neighbours: string[] = result.records[0]?.get("neighbours") ?? [];
      const diagnostics: ElementDiagnostic[] = await new WriteValidationService().validate(tx, context, new Set(neighbours));

      return { deleted, diagnostics };
    });
  }
}
