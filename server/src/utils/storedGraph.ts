import { createHash } from "node:crypto";
import InternalServerError from "../errors/server.error.js";
import type {
  BaseNodeProperties,
  ElementDiagnostic,
  ElementGraph,
  ElementNode,
  ElementNodeMeta,
  ElementRelation,
  ElementResponse,
  Fingerprint,
  ModelAnnotationShape,
  ModelAttribute,
  ModelContext,
  NodeUpdateObject,
  RefResolution,
} from "../models/types.js";
import { fromStoredObjects, fromStoredSelector, toNativeTypes, valueToNativeType } from "./helper.js";
import { ELEMENT_DIAGNOSTIC_CODE } from "./instanceMapper.js";
import {
  familyRefOf,
  findShape,
  getBaseNodeRef,
  getNodeAttributes,
  getShapeProperties,
  resolveClassifierRef,
  resolveRelationRef,
  resolveShapeRef,
} from "./modelHelper.js";
import { BASE_NODE_REF, RelationType } from "./ramen.js";

/**
 * A graph by its stored names (labels, relationship types, annotation `type`), as loaded from the database, and its
 * conversion to the element format with the names resolved to model refs.
 *
 * @packageDocumentation
 */

/** A finding of the resolution, with the nodes it concerns (a relation's finding concerns both ends) */
export interface ResolutionFinding {
  diagnostic: ElementDiagnostic;
  uuids: string[];
}

/** A node by its stored names, with native values */
export interface StoredGraphNode {
  nodeLabels: string[];
  properties: BaseNodeProperties & Record<string, unknown>;
  /** See {@linkcode fingerprintOf}, if read with `outgoing` */
  fingerprint?: Fingerprint;
  /** See {@linkcode ElementNodeMeta}, if read with `parentCount` or `referrerCount` */
  meta?: ElementNodeMeta;
}

/** A relationship by its stored type */
export interface StoredGraphRelation {
  type: string;
  /** uuid of the start node */
  from: string;
  /** uuid of the end node */
  to: string;
}

/** Nodes by uuid, relationships by {@linkcode relationKey} */
export interface StoredGraph {
  nodes: Map<string, StoredGraphNode>;
  relations: Map<string, StoredGraphRelation>;
}

/** A node as the queries return it: its properties as stored (with Neo4j types) and its labels */
export interface StoredNodeRecord {
  properties: object;
  nodeLabels: string[];
  /** For the fingerprint: the outgoing relationships as `TYPE>uuid`, see {@linkcode storedNodeCypher} */
  outgoing?: string[];
  /** Collections and Contents: the number of Collections the node is `PART_OF` (a Neo4j integer), see {@linkcode parentCountCypher} */
  parentCount?: unknown;
  /** Collections, Contents and Entities: the number of Annotations that refer to the node (a Neo4j integer), see {@linkcode referrerCountCypher} */
  referrerCount?: unknown;
}

/** The relationship type that connects an annotation to the node it annotates (a RAMEN base relation) */
export const HAS_ANNOTATION = "HAS_ANNOTATION" as const satisfies RelationType;

/** The relationships a save writes with a node, so its fingerprint covers them. Not `PART_OF`: a move is no conflict. */
const SAVED_RELATION_TYPES = ["HAS_ANNOTATION", "REFERS_TO"] as const satisfies readonly RelationType[];

/**
 * Adds a node from a query result with native values (a selector stored as JSON string parsed, see
 * `fromStoredSelector`) and its fingerprint, unless it is already in the graph.
 *
 * @param {StoredGraph} graph - The graph, changed in place.
 * @param {StoredNodeRecord} record - The node as the query returned it.
 */
export function addStoredNode(graph: StoredGraph, record: StoredNodeRecord): void {
  const uuid: string = uuidOf(record.properties);

  if (!graph.nodes.has(uuid)) {
    const meta: ElementNodeMeta | undefined = metaOf(record);
    const properties = fromStoredSelector(
      toNativeTypes(record.properties) as Record<string, unknown>,
    ) as StoredGraphNode["properties"];

    graph.nodes.set(uuid, {
      nodeLabels: record.nodeLabels,
      properties,
      ...(record.outgoing && { fingerprint: fingerprintOf(properties, record.outgoing) }),
      ...(meta && { meta }),
    });
  }
}

/**
 * Adds a relationship.
 *
 * @param {StoredGraph} graph - The graph, changed in place.
 * @param {StoredGraphRelation} relation - The relationship.
 */
export function addStoredRelation(graph: StoredGraph, relation: StoredGraphRelation): void {
  graph.relations.set(relationKey(relation), relation);
}

/**
 * The value of a key in a cache, computed and stored on first use.
 *
 * @param {Map<string, T>} cache - The cache.
 * @param {string} key - The key.
 * @param {() => T} compute - Computes the value of a missing key.
 * @returns {T} The value.
 */
function cachedValue<T>(cache: Map<string, T>, key: string, compute: () => T): T {
  if (!cache.has(key)) {
    cache.set(key, compute());
  }

  return cache.get(key) as T;
}

/**
 * The carrier of each annotation whose carrier is in the graph: the start node of its incoming `HAS_ANNOTATION`.
 *
 * @param {StoredGraph} graph - The graph.
 * @returns {Map<string, string>} The carrier's uuid by the annotation's uuid.
 */
export function carriersOf(graph: StoredGraph): Map<string, string> {
  const carriers = new Map<string, string>();

  for (const relation of graph.relations.values()) {
    if (relation.type === HAS_ANNOTATION && graph.nodes.has(relation.from)) {
      carriers.set(relation.to, relation.from);
    }
  }

  return carriers;
}

/**
 * A hash of a node's values and outgoing {@linkcode SAVED_RELATION_TYPES}, to detect changes since a read.
 *
 * @param {Record<string, unknown>} properties - The properties with native values.
 * @param {string[]} outgoing - The outgoing relationships as `TYPE>uuid`.
 * @returns {Fingerprint} The fingerprint.
 */
export function fingerprintOf(properties: Record<string, unknown>, outgoing: string[]): Fingerprint {
  return createHash("sha1")
    .update(JSON.stringify(sortKeys({ properties, relations: [...outgoing].sort() })))
    .digest("hex");
}

/**
 * The counts a query read for a node, with native values.
 *
 * @param {StoredNodeRecord} record - The node as the query returned it.
 * @returns {ElementNodeMeta | undefined} The counts, or `undefined` if none was read.
 */
function metaOf(record: StoredNodeRecord): ElementNodeMeta | undefined {
  if (record.parentCount === undefined && record.referrerCount === undefined) {
    return undefined;
  }

  return {
    ...(record.parentCount !== undefined && { parentCount: Number(valueToNativeType(record.parentCount)) }),
    ...(record.referrerCount !== undefined && { referrerCount: Number(valueToNativeType(record.referrerCount)) }),
  };
}

/**
 * A Cypher count of the Collections a node is `PART_OF`, for {@linkcode StoredNodeRecord.parentCount}.
 *
 * @param {string} variable - Name of the node variable.
 * @returns {string} The count expression.
 */
export function parentCountCypher(variable: string): string {
  return `COUNT { (${variable})-[:PART_OF]->(:Collection) }`;
}

/**
 * A Cypher count of the Annotations that refer to a node, for {@linkcode StoredNodeRecord.referrerCount}.
 *
 * @param {string} variable - Name of the node variable.
 * @returns {string} The count expression.
 */
export function referrerCountCypher(variable: string): string {
  return `COUNT { (:Annotation)-[:REFERS_TO]->(${variable}) }`;
}

/**
 * The key of a relationship. Relationships have no id: the ends and the type identify them.
 *
 * @param {StoredGraphRelation} relation - The relationship.
 * @returns {string} `<from>|<type>|<to>`.
 */
export function relationKey(relation: StoredGraphRelation): string {
  return `${relation.from}|${relation.type}|${relation.to}`;
}

/**
 * A copy of a value with the keys of all objects in it sorted, so its JSON doesn't depend on the key order.
 *
 * @param {unknown} value - The value, e.g. node properties.
 * @returns {unknown} The copy.
 */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  } else if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  } else {
    return value;
  }
}

/**
 * A Cypher map of a node as a {@linkcode StoredNodeRecord}, with `outgoing`.
 *
 * @param {string} variable - Name of the node variable.
 * @returns {string} The map expression.
 */
export function storedNodeCypher(variable: string): string {
  const relation = `${variable}_outgoing`;
  const end = `${variable}_end`;

  return `{properties: ${variable} {.*}, nodeLabels: labels(${variable}), outgoing: [(${variable})-[${relation}:${SAVED_RELATION_TYPES.join("|")}]->(${end}) | type(${relation}) + '>' + ${end}.uuid]}`;
}

/**
 * Converts a graph to the element format: classifiers resolved from the labels, annotations resolved from their carrier
 * and `type` (along the chain of carriers for annotations on annotations), relations from the classifiers of their ends
 * and their type. Unresolvable names give `classifierRef: null` or `relationRef: null`, with a finding; nothing is left
 * out, so reads show the stored data as it is. The stored labels are kept in `nodeLabels`, `Object` values are parsed by
 * the attributes of the resolved classifier or shape.
 *
 * @param {ModelContext} context - The model context.
 * @param {StoredGraph} graph - The graph.
 * @returns {{ elements: ElementGraph; findings: ResolutionFinding[] }} The elements and the findings of the resolution.
 */
export function toElementGraph(
  context: ModelContext,
  graph: StoredGraph,
): { elements: ElementGraph; findings: ResolutionFinding[] } {
  const findings: ResolutionFinding[] = [];
  const carrierOf: Map<string, string> = carriersOf(graph);
  const resolved = new Map<string, ElementNode>();
  // Most nodes share their labels, carrier and type with many others: each combination is looked up in the model once
  const classifiers = new Map<string, { resolution: RefResolution; isAnnotation: boolean; fields: ModelAttribute[] }>();
  const shapes = new Map<string, { resolution: RefResolution; familyRef: string | null; fields: ModelAttribute[] }>();
  const relationRefs = new Map<string, RefResolution>();

  /** Resolves a node, and before an annotation its carrier. `visiting` guards against cycles of annotations. */
  function resolve(uuid: string, visiting: Set<string>): ElementNode {
    const known: ElementNode | undefined = resolved.get(uuid);

    if (known) {
      return known;
    }

    const node: StoredGraphNode | undefined = graph.nodes.get(uuid);

    if (!node) {
      throw new InternalServerError(`The stored graph has no node ${uuid}.`);
    }

    const {
      resolution: labelResolution,
      isAnnotation,
      fields: classifierFields,
    } = cachedValue(classifiers, node.nodeLabels.join("\0"), () => {
      const resolution: RefResolution = resolveClassifierRef(context, node.nodeLabels);
      const isAnnotation: boolean = !!resolution.ref && getBaseNodeRef(context, resolution.ref) === BASE_NODE_REF.Annotation;

      return {
        resolution,
        isAnnotation,
        // An annotation's attributes come from its shape
        fields: resolution.ref && !isAnnotation ? getNodeAttributes(context, resolution.ref) : [],
      };
    });
    const stored = {
      nodeLabels: node.nodeLabels,
      properties: node.properties,
      ...(node.fingerprint && { fingerprint: node.fingerprint }),
      ...(node.meta && { meta: node.meta }),
    };
    let element: ElementNode;
    let problem: string | undefined = labelResolution.problem;
    let fields: ModelAttribute[] = classifierFields;

    if (isAnnotation) {
      const carrierUuid: string | undefined = carrierOf.get(uuid);
      const carrierRef: string | null =
        carrierUuid && !visiting.has(carrierUuid) ? resolve(carrierUuid, new Set([...visiting, uuid])).classifierRef : null;
      const type: unknown = node.properties.type;
      let shapeResolution: RefResolution;
      let familyRef: string | null = null;

      if (typeof type !== "string") {
        shapeResolution = { ref: null, problem: "The annotation has no type" };
      } else if (!carrierRef) {
        shapeResolution = { ref: null, problem: `Annotation type "${type}" without a carrier that can be resolved` };
      } else {
        ({
          resolution: shapeResolution,
          familyRef,
          fields,
        } = cachedValue(shapes, `${carrierRef}\0${type}`, () => {
          const resolution: RefResolution = resolveShapeRef(context, carrierRef, type);
          const shape: ModelAnnotationShape | undefined = resolution.ref ? findShape(context, resolution.ref) : undefined;

          return {
            resolution,
            familyRef: shape ? familyRefOf(shape) : null,
            fields: shape ? getShapeProperties(shape) : [],
          };
        }));
      }

      element = { ...stored, classifierRef: familyRef, shapeRef: shapeResolution.ref };
      problem = shapeResolution.problem;
    } else {
      element = { ...stored, classifierRef: labelResolution.ref };
    }

    element.properties = fromStoredObjects(context, node.properties, fields) as ElementNode["properties"];

    if (problem) {
      findings.push({
        diagnostic: { severity: "error", code: ELEMENT_DIAGNOSTIC_CODE.NODE_TYPE_UNRESOLVED, message: problem, uuid },
        uuids: [uuid],
      });
    }

    resolved.set(uuid, element);

    return element;
  }

  const nodes: ElementNode[] = [...graph.nodes.keys()].map((uuid) => resolve(uuid, new Set()));
  const relations: ElementRelation[] = [];

  for (const relation of graph.relations.values()) {
    const fromRef: string | null | undefined = resolved.get(relation.from)?.classifierRef;
    const toRef: string | null | undefined = resolved.get(relation.to)?.classifierRef;

    // An end that couldn't be resolved already has its finding
    if (!fromRef || !toRef) {
      relations.push({ relationRef: null, type: relation.type, from: relation.from, to: relation.to });
      continue;
    }

    const resolution: RefResolution = cachedValue(relationRefs, `${fromRef}\0${relation.type}\0${toRef}`, () =>
      resolveRelationRef(context, fromRef, relation.type, toRef),
    );

    relations.push({ relationRef: resolution.ref, type: relation.type, from: relation.from, to: relation.to });

    if (!resolution.ref) {
      findings.push({
        diagnostic: {
          severity: "error",
          code: ELEMENT_DIAGNOSTIC_CODE.RELATION_NOT_ALLOWED,
          message: `${resolution.problem} (from ${relation.from} to ${relation.to})`,
          uuid: relation.from,
        },
        uuids: [relation.from, relation.to],
      });
    }
  }

  return { elements: { nodes, relations }, findings };
}

/**
 * Builds a read response in the element format from query results: the nodes in the order given (duplicates once), the
 * relations, and the findings of resolving them as diagnostics. The format of every read that returns nodes.
 *
 * @param {ModelContext} context - The model context.
 * @param {StoredNodeRecord[]} records - The nodes as the query returned them; listings keep this order.
 * @param {StoredGraphRelation[]} [relations] - The relationships between them, e.g. `PART_OF` along an ancestry.
 * @returns {ElementResponse} The response.
 */
export function toElementResponse(
  context: ModelContext,
  records: StoredNodeRecord[],
  relations: StoredGraphRelation[] = [],
): ElementResponse {
  const graph: StoredGraph = { nodes: new Map(), relations: new Map() };

  for (const record of records) {
    addStoredNode(graph, record);
  }

  for (const relation of relations) {
    addStoredRelation(graph, relation);
  }

  const { elements, findings } = toElementGraph(context, graph);

  return { ...elements, diagnostics: findings.map((finding) => finding.diagnostic) };
}

/**
 * The nodes a write touches: created and updated nodes, both ends of removed and attached relationships, and the
 * former neighbours of deleted nodes and deleted orphans (they lose a relationship), except deleted nodes and orphans.
 *
 * @param {NodeUpdateObject} changes - The changes of the write.
 * @param {string[]} neighboursOfDeleted - uuids of the nodes the deleted nodes and orphans were connected to.
 * @param {string[]} deletedOrphans - uuids of the annotations the write deleted because they had no carrier left.
 * @returns {Set<string>} The uuids.
 */
export function touchedUuids(changes: NodeUpdateObject, neighboursOfDeleted: string[], deletedOrphans: string[]): Set<string> {
  const deletedUuids = new Set<string>([...changes.delete.map((node) => uuidOf(node.properties)), ...deletedOrphans]);
  const uuids = new Set<string>([
    ...[...changes.create, ...changes.update].map((node) => uuidOf(node.properties)),
    ...[...changes.remove, ...changes.attach].flatMap((edge) => [edge.startUuid, edge.endUuid]),
    ...neighboursOfDeleted,
  ]);

  return new Set<string>([...uuids].filter((uuid) => !deletedUuids.has(uuid)));
}

/**
 * The uuid in a node's properties.
 *
 * @param {object} properties - The properties of a node.
 * @returns {string} The uuid.
 */
function uuidOf(properties: object): string {
  return (properties as BaseNodeProperties).uuid;
}
