import { ManagedTransaction, QueryResult } from "neo4j-driver";
import { describeErrorChain } from "../utils/error.js";
import Neo4jDriver from "../database/neo4j.js";
import ConflictError from "../errors/conflict.error.js";
import NotFoundError from "../errors/notFound.error.js";
import ValidationError from "../errors/validation.error.js";
import logger from "../logger.js";
import type { BaseNodeProperties, ElementDiagnostic, ModelContext, NodeUpdateObject, WriteResponse } from "../models/types.js";
import { ELEMENT_DIAGNOSTIC_CODE, validateElements } from "../utils/instanceMapper.js";
import { buildSubgraphUpdateQuery, toNeo4jChanges } from "../utils/nodeUpdate.js";
import { baseNodePattern } from "../utils/ramen.js";
import {
  addStoredNode,
  addStoredRelation,
  carriersOf,
  HAS_ANNOTATION,
  ResolutionFinding,
  StoredGraph,
  StoredGraphRelation,
  StoredNodeRecord,
  toElementGraph,
  touchedUuids,
} from "../utils/storedGraph.js";

/* eslint-disable @typescript-eslint/no-unsafe-assignment -- db results can not be typed (only with assertion) which is too cumbersome for now */

/** The longest chain of annotations on annotations that is followed to find the carrier of an annotation */
const MAX_CARRIER_CHAIN = 5;

/**
 * How writes that don't match the model are handled: `report` logs and returns the findings and saves anyway,
 * `enforce` rejects them with 400 and rolls back.
 */
const VALIDATION_MODE: "report" | "enforce" = "report";

/**
 * Writes changes and validates them with the model in one transaction: the write runs first, then the part of the
 * database it touches is read back (with the uncommitted changes) and validated with RAMEN core and the app's own
 * checks ({@link validateElements}). Only findings of the touched nodes count, since the edges of the loaded part
 * produce findings that don't belong to the write.
 */
export default class WriteValidationService {
  /**
   * Writes the changes of a graph and validates the result. `report` mode (`VALIDATION_MODE`) logs and returns
   * the findings and commits anyway, `enforce` rolls back writes with errors.
   *
   * @param {ModelContext} context - The model context.
   * @param {NodeUpdateObject} changes - The changes of the write, with the values as sent.
   * @returns {Promise<WriteResponse>} The findings and the deleted orphans.
   * @throws {NotFoundError} If a modified node or the end of an added relation doesn't exist (rolled back).
   * @throws {ConflictError} If a modified node would get another classifier or shape (rolled back).
   * @throws {ValidationError} In `enforce` mode, if there are errors (rolled back).
   */
  public async write(context: ModelContext, changes: NodeUpdateObject): Promise<WriteResponse> {
    const params = toNeo4jChanges(changes, context);

    // Returning from the callback commits the transaction, throwing rolls it back
    return Neo4jDriver.commitOrRollback(async (tx) => {
      const query: string = buildSubgraphUpdateQuery();
      const writeResult: QueryResult = await tx.run(query, params);
      const record = writeResult.records[0];
      const missing: string[] = (record?.get("missing") ?? []) as string[];

      if (!record || missing.length > 0) {
        throw new NotFoundError(`Nodes not found: ${missing.join(", ")}`);
      }

      const reclassified: string[] = record.get("reclassified") as string[];

      if (reclassified.length > 0) {
        throw new ConflictError(`A saved node can't change its classifier or shape: ${reclassified.join(", ")}`);
      }

      const deletedOrphans: string[] = record.get("deletedOrphans") as string[];
      const touched: Set<string> = touchedUuids(changes, record.get("neighboursOfDeleted") as string[], deletedOrphans);
      const diagnostics: ElementDiagnostic[] = await this.validate(tx, context, touched);

      return { diagnostics, deletedOrphans };
    });
  }

  /**
   * Validates the touched nodes as the transaction sees them.
   *
   * The neighbourhood is every touched node with all its relationships and neighbours (so its relation counts are complete),
   * plus the carriers of the loaded annotations (to resolve their annotation type).
   *
   * In `report` mode a failing validation is logged and the write is saved without it. A failing neighbourhood query fails the
   * transaction, and with it the write, in every mode.
   *
   * @param {ManagedTransaction} tx - The transaction of the write.
   * @param {ModelContext} context - The model context.
   * @param {Set<string>} touched - uuids of the touched nodes.
   * @returns {Promise<ElementDiagnostic[]>} The findings of the touched nodes.
   * @throws {ValidationError} In `enforce` mode, if there are errors.
   */
  private async validate(tx: ManagedTransaction, context: ModelContext, touched: Set<string>): Promise<ElementDiagnostic[]> {
    const mode: "report" | "enforce" = VALIDATION_MODE;
    const neighbourhood: StoredGraph = await this.loadNeighbourhood(tx, [...touched]);
    let diagnostics: ElementDiagnostic[];

    try {
      diagnostics = this.validateGraph(context, neighbourhood, touched);
    } catch (error: unknown) {
      if (mode === "enforce") {
        throw error;
      }

      logger.error(
        `Write validation failed for ${touched.size} touched node(s), the write is saved without validation\n${describeErrorChain(error)}`,
        { touched: [...touched] },
      );

      return [];
    }

    if (diagnostics.length > 0) {
      logger.warn(`Write validation: ${diagnostics.length} finding(s) on ${touched.size} touched node(s)`, {
        mode,
        diagnostics,
      });
    }

    if (mode === "enforce" && diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
      throw new ValidationError("The data doesn't match the model.", { diagnostics });
    }

    return diagnostics;
  }

  /**
   * Validates a graph, with the findings of resolving its names, filtered to the touched nodes.
   *
   * @param {ModelContext} context - The model context.
   * @param {StoredGraph} graph - The graph after the write.
   * @param {Set<string>} touched - uuids of the touched nodes.
   * @returns {ElementDiagnostic[]} The findings.
   */
  private validateGraph(context: ModelContext, graph: StoredGraph, touched: Set<string>): ElementDiagnostic[] {
    const { elements, findings } = toElementGraph(context, graph);
    const touchedFindings: ResolutionFinding[] = findings.filter((finding) => finding.uuids.some((uuid) => touched.has(uuid)));
    const unresolvedUuids = new Set<string>(
      findings
        .filter((finding) => finding.diagnostic.code === ELEMENT_DIAGNOSTIC_CODE.NODE_TYPE_UNRESOLVED)
        .flatMap((finding) => finding.uuids),
    );
    // The resolution already reported unresolvable nodes, with the reason
    const validation: ElementDiagnostic[] = validateElements(context, elements, touched).filter(
      (diagnostic) =>
        !(diagnostic.code === ELEMENT_DIAGNOSTIC_CODE.NODE_TYPE_UNRESOLVED && unresolvedUuids.has(diagnostic.uuid ?? "")),
    );

    return [...touchedFindings.map((finding) => finding.diagnostic), ...validation];
  }

  /**
   * Loads the neighbourhood of a write: the touched nodes with all their relationships and neighbours, and the chains of
   * carriers of the loaded annotations whose carrier isn't loaded yet.
   *
   * @param {ManagedTransaction} tx - The transaction of the write, so the changes are visible.
   * @param {string[]} uuids - uuids of the touched nodes.
   * @returns {Promise<StoredGraph>} The graph as stored.
   */
  private async loadNeighbourhood(tx: ManagedTransaction, uuids: string[]): Promise<StoredGraph> {
    const graph: StoredGraph = { nodes: new Map(), relations: new Map() };

    const neighbourhoodResult = await tx.run(
      `
      UNWIND $uuids AS uuid
      MATCH ${baseNodePattern("n", "uuid: uuid")}
      OPTIONAL MATCH (n)-[r]-${baseNodePattern("m")}

      RETURN
        {properties: n {.*}, nodeLabels: labels(n)} AS node,
        collect(CASE WHEN r IS NULL THEN null ELSE {
          type: type(r),
          from: startNode(r).uuid,
          to: endNode(r).uuid,
          neighbour: {properties: m {.*}, nodeLabels: labels(m)}
        } END) AS links
      `,
      { uuids },
    );

    for (const record of neighbourhoodResult.records) {
      addStoredNode(graph, record.get("node") as StoredNodeRecord);

      for (const link of record.get("links") as (StoredGraphRelation & { neighbour: StoredNodeRecord })[]) {
        addStoredNode(graph, link.neighbour);
        addStoredRelation(graph, { type: link.type, from: link.from, to: link.to });
      }
    }

    const withoutCarrier: string[] = this.annotationsWithoutCarrier(graph);

    if (withoutCarrier.length === 0) {
      return graph;
    }

    const chainResult = await tx.run(
      `
      UNWIND $uuids AS uuid
      MATCH path = (carrier)-[:${HAS_ANNOTATION}*1..${MAX_CARRIER_CHAIN}]->(a:Annotation {uuid: uuid})
      WHERE NOT carrier:Annotation AND (carrier:Content OR carrier:Collection OR carrier:Entity)

      RETURN [x IN nodes(path) | {properties: x {.*}, nodeLabels: labels(x)}] AS chain
      `,
      { uuids: withoutCarrier },
    );

    for (const record of chainResult.records) {
      const chain: StoredNodeRecord[] = record.get("chain");

      chain.forEach((node, index) => {
        addStoredNode(graph, node);

        if (index > 0) {
          addStoredRelation(graph, {
            type: HAS_ANNOTATION,
            from: (chain[index - 1].properties as BaseNodeProperties).uuid,
            to: (node.properties as BaseNodeProperties).uuid,
          });
        }
      });
    }

    return graph;
  }

  /** uuids of the annotations in the graph without an incoming `HAS_ANNOTATION` from a node in the graph */
  private annotationsWithoutCarrier(graph: StoredGraph): string[] {
    const carriers: Map<string, string> = carriersOf(graph);

    return [...graph.nodes.entries()]
      .filter(([uuid, node]) => node.nodeLabels.includes("Annotation") && !carriers.has(uuid))
      .map(([uuid]) => uuid);
  }
}
