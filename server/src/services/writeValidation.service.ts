import { ManagedTransaction, QueryResult } from "neo4j-driver";
import Neo4jDriver from "../database/neo4j.js";
import ConflictError from "../errors/conflict.error.js";
import NotFoundError from "../errors/notFound.error.js";
import ValidationError from "../errors/validation.error.js";
import logger from "../logger.js";
import type {
  BaseNodeProperties,
  ElementDiagnostic,
  Fingerprint,
  ModelContext,
  NodeUpdateObject,
  WriteResponse,
} from "../models/types.js";
import { ELEMENT_DIAGNOSTIC_CODE, validateElements } from "../utils/instanceMapper.js";
import { buildSubgraphUpdateQuery } from "../utils/nodeUpdate.js";
import { baseNodePattern } from "../utils/ramen.js";
import {
  addStoredNode,
  addStoredRelation,
  carriersOf,
  HAS_ANNOTATION,
  parentCountCypher,
  ResolutionFinding,
  StoredGraph,
  StoredGraphNode,
  StoredGraphRelation,
  StoredNodeRecord,
  storedNodeCypher,
  toElementGraph,
  touchedUuids,
} from "../utils/storedGraph.js";

/* eslint-disable @typescript-eslint/no-unsafe-assignment -- db results can not be typed (only with assertion) which is too cumbersome for now */

/** The longest chain of annotations on annotations that is followed to find the carrier of an annotation */
const MAX_CARRIER_CHAIN = 5;

/**
 * Writes changes and validates them with the model in one transaction, rolled back on errors. The write runs first,
 * then only the area around the touched nodes is read back (with the uncommitted changes) and validated
 * ({@link validateElements}).
 * Findings of the other loaded nodes don't count: they are context and lack their own relations.
 */
export default class WriteValidationService {
  /**
   * Writes the changes of a graph and validates the result. Writes with errors are rolled back, warnings are returned.
   *
   * @param {ModelContext} context - The model context.
   * @param {NodeUpdateObject} changes - The changes of the write, as `toNodeChanges` returns them.
   * @returns {Promise<Omit<WriteResponse, "stampedAt">>} The warnings, the deleted orphans, and the new fingerprints and
   *   parent counts of the touched nodes.
   * @throws {NotFoundError} If a modified node or the end of an added relation doesn't exist (rolled back).
   * @throws {ConflictError} If a modified or deleted node changed since it was read, or would get another classifier or
   *   shape, or an added `PART_OF` would put a node below itself, or a removed `PART_OF` no longer exists (rolled back).
   * @throws {ValidationError} If the touched nodes have errors (rolled back).
   */
  public async write(context: ModelContext, changes: NodeUpdateObject): Promise<Omit<WriteResponse, "stampedAt">> {
    // Returning from the callback commits the transaction, throwing rolls it back
    return Neo4jDriver.commitOrRollback(async (tx) => {
      await this.checkFingerprints(tx, changes.fingerprints);

      const query: string = buildSubgraphUpdateQuery();
      const writeResult: QueryResult = await tx.run(query, changes);
      const record = writeResult.records[0];
      const missing: string[] = (record?.get("missing") ?? []) as string[];

      if (!record || missing.length > 0) {
        throw new NotFoundError(`Nodes not found: ${missing.join(", ")}`);
      }

      const reclassified: string[] = record.get("reclassified") as string[];

      if (reclassified.length > 0) {
        throw new ConflictError(`A saved node can't change its classifier or shape: ${reclassified.join(", ")}`);
      }

      const cyclic: string[] = record.get("cyclic") as string[];

      if (cyclic.length > 0) {
        throw new ConflictError(`A collection can't be placed inside itself or one of its own parts (${cyclic.join(", ")}).`);
      }

      const detached: string[] = record.get("detached") as string[];

      // Without this, a move based on an outdated listing would add the new parent and keep the current one
      if (detached.length > 0) {
        throw new ConflictError(
          `Elements are no longer in the collection they were listed in; they were moved or removed in the meantime (${detached.join(", ")}). Reload the list and try again.`,
        );
      }

      const deletedOrphans: string[] = record.get("deletedOrphans") as string[];
      const touched: Set<string> = touchedUuids(changes, record.get("neighboursOfDeleted") as string[], deletedOrphans);
      const diagnostics: ElementDiagnostic[] = await this.validate(tx, context, touched);
      const nodes: StoredGraphNode[] = await this.readNodes(tx, [...touched], { lock: false });
      const parentCounts: [string, number][] = nodes.flatMap((node) =>
        node.meta?.parentCount === undefined ? [] : [[node.properties.uuid, node.meta.parentCount]],
      );

      return {
        diagnostics,
        deletedOrphans,
        fingerprints: Object.fromEntries(nodes.map((node) => [node.properties.uuid, node.fingerprint ?? ""])),
        parentCounts: Object.fromEntries(parentCounts),
      };
    });
  }

  /**
   * Locks the updated and deleted nodes and compares their fingerprints. Missing nodes are left to the write (404).
   *
   * @param {ManagedTransaction} tx - The transaction of the write.
   * @param {Map<string, Fingerprint>} expected - The fingerprints as read, by uuid.
   * @throws {ConflictError} If a node changed since it was read.
   */
  private async checkFingerprints(tx: ManagedTransaction, expected: Map<string, Fingerprint>): Promise<void> {
    const uuids: string[] = [...expected.keys()];

    if (uuids.length === 0) {
      return;
    }

    const current = new Map<string, Fingerprint>(
      (await this.readNodes(tx, uuids, { lock: true })).map((node) => [node.properties.uuid, node.fingerprint ?? ""]),
    );
    const changed: string[] = uuids.filter((uuid) => current.has(uuid) && current.get(uuid) !== expected.get(uuid));

    if (changed.length > 0) {
      throw new ConflictError(
        `Someone else changed this in the meantime. Copy your edits, then reload to see their changes (${changed.join(", ")}).`,
      );
    }
  }

  /**
   * Nodes as they are now, with their fingerprints and, for Collections and Contents, their parent counts.
   *
   * @param {ManagedTransaction} tx - The transaction.
   * @param {string[]} uuids - uuids of the nodes; unknown ones are skipped.
   * @param {object} options - Options.
   * @param {boolean} options.lock - Write-lock the nodes first (released when the transaction ends).
   * @returns {Promise<StoredGraphNode[]>} The nodes.
   */
  private async readNodes(tx: ManagedTransaction, uuids: string[], options: { lock: boolean }): Promise<StoredGraphNode[]> {
    const result: QueryResult = await tx.run(
      `
      UNWIND $uuids AS uuid
      MATCH ${baseNodePattern("n", "uuid: uuid")}
      WITH collect(n) AS nodes
      ${options.lock ? "CALL apoc.lock.nodes(nodes)" : ""}
      UNWIND nodes AS n
      WITH n, ${storedNodeCypher("n")} AS record
      RETURN CASE WHEN n:Collection OR n:Content THEN record {.*, parentCount: ${parentCountCypher("n")}} ELSE record END AS node
      `,
      { uuids },
    );
    const graph: StoredGraph = { nodes: new Map(), relations: new Map() };

    for (const record of result.records) {
      addStoredNode(graph, record.get("node") as StoredNodeRecord);
    }

    return [...graph.nodes.values()];
  }

  /**
   * Validates the touched nodes as the transaction sees them, in the context of their neighbourhood (see
   * {@linkcode loadNeighbourhood}). Findings about the neighbours themselves are dropped.
   *
   * @param {ManagedTransaction} tx - The transaction of the write.
   * @param {ModelContext} context - The model context.
   * @param {Set<string>} touched - uuids of the touched nodes.
   * @returns {Promise<ElementDiagnostic[]>} The findings of the touched nodes, only warnings.
   * @throws {ValidationError} If there are errors.
   */
  public async validate(tx: ManagedTransaction, context: ModelContext, touched: Set<string>): Promise<ElementDiagnostic[]> {
    const neighbourhood: StoredGraph = await this.loadNeighbourhood(tx, [...touched]);
    const diagnostics: ElementDiagnostic[] = this.validateGraph(context, neighbourhood, touched);

    if (diagnostics.length > 0) {
      logger.warn(`Write validation: ${diagnostics.length} finding(s) on ${touched.size} touched node(s)`, { diagnostics });
    }

    if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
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
   * Loads the nodes needed to validate the touched nodes:
   *
   * - the touched nodes with all their relationships and neighbours, so their relation types and counts can be checked,
   * - for every loaded annotation, its chain up to its carrier, which decides its annotation type.
   *
   * The neighbours' own relationships aren't loaded (e.g. a neighbouring annotation's `REFERS_TO`).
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
      // Nodes once, not per relationship: the Content would repeat its whole text for every annotation
      WITH collect(DISTINCT n) + collect(DISTINCT m) AS nodes, collect(DISTINCT r) AS relationships

      RETURN
        [x IN nodes | {properties: x {.*}, nodeLabels: labels(x)}] AS nodes,
        [r IN relationships | {type: type(r), from: startNode(r).uuid, to: endNode(r).uuid}] AS relations
      `,
      { uuids },
    );
    // Aggregating without grouping always returns one row
    const record = neighbourhoodResult.records[0];

    for (const node of record.get("nodes") as StoredNodeRecord[]) {
      addStoredNode(graph, node);
    }

    for (const relation of record.get("relations") as StoredGraphRelation[]) {
      addStoredRelation(graph, relation);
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
