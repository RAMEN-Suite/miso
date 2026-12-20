import { ModelRef } from "@ramen-suite/core";
import ValidationError from "../errors/validation.error.js";
import type { WritePayload } from "../schemas/requestFormats.schema.js";
import {
  ElementNode,
  ElementRelation,
  ModelAnnotationShape,
  ModelAttribute,
  ModelContext,
  Node,
  NodeUpdateObject,
} from "../models/types.js";
import { toNeo4jTypes, toStoredSelector } from "./helper.js";
import { findShape, getBaseNodeRef, getNodeAttributes, getShapeProperties } from "./modelHelper.js";
import { BASE_NODE_REF, baseNodePattern, isRelationType, RelationType } from "./ramen.js";
import { HAS_ANNOTATION } from "./storedGraph.js";
import { getSystemAttributeNames, stampSystemAttributes, SystemAttributeNames, SystemStamp } from "./systemAttributes.js";

/** The relation from an owner down to the nodes it owns */
interface Ownership {
  relationType: RelationType;
  /** Seen from the owner */
  direction: "outgoing" | "incoming";
  /** An `apoc.path` label filter for the owned nodes */
  labelFilter: string;
}

/**
 * Converts a node for the write query: labels and properties only, values converted by its shape (annotations) or
 * classifier. Annotations get their `type` from the shape and the selector as JSON string.
 */
function convertNodeToNeo4jFormat(node: Node<object>, context: ModelContext): Node<object> {
  const baseNodeRef: string | undefined = node.classifierRef ? getBaseNodeRef(context, node.classifierRef) : undefined;

  if (baseNodeRef === BASE_NODE_REF.Annotation) {
    const shape: ModelAnnotationShape | undefined = node.shapeRef ? findShape(context, node.shapeRef) : undefined;
    const fields: ModelAttribute[] = shape ? getShapeProperties(shape) : [];

    const properties: Record<string, unknown> = toStoredSelector(toNeo4jTypes(context, node.properties, fields));

    return { nodeLabels: node.nodeLabels, properties: shape ? { ...properties, type: shape.type } : properties };
  } else {
    const fields: ModelAttribute[] = node.classifierRef ? getNodeAttributes(context, node.classifierRef) : [];

    return { nodeLabels: node.nodeLabels, properties: toNeo4jTypes(context, node.properties, fields) };
  }
}

/**
 * The labels a node is stored with: the names of its classifier's lineage, RAMEN base node first.
 *
 * @param {ModelContext} context - The model context.
 * @param {ElementNode} node - The node of the payload.
 * @returns {string[]} The labels.
 * @throws {ValidationError} If the classifier is missing or not in the model.
 */
function nodeLabelsOf(context: ModelContext, node: ElementNode): string[] {
  if (!node.classifierRef || !context.model.getNode(node.classifierRef)) {
    throw new ValidationError(`Node ${node.properties.uuid} has an unknown node type: ${String(node.classifierRef)}.`);
  }

  if (node.shapeRef && !findShape(context, node.shapeRef)) {
    throw new ValidationError(`Node ${node.properties.uuid} has an unknown annotation type: ${node.shapeRef}.`);
  }

  return context.model.getNodeLineage(node.classifierRef).map((item) => item.name);
}

/**
 * The system attributes of a payload node: those of its classifier and, for annotations, of its shape.
 *
 * @param {ModelContext} context - The model context.
 * @param {ElementNode} node - The node of the payload, with a known classifier.
 * @returns {SystemAttributeNames} The mapped property names.
 */
function systemAttributeNamesOf(context: ModelContext, node: ElementNode): SystemAttributeNames {
  const shape: ModelAnnotationShape | undefined = node.shapeRef ? findShape(context, node.shapeRef) : undefined;
  const attributes: ModelAttribute[] = [
    ...(node.classifierRef ? getNodeAttributes(context, node.classifierRef) : []),
    ...(shape ? getShapeProperties(shape) : []),
  ];

  return getSystemAttributeNames(context, attributes);
}

/**
 * The relationship of a payload relation as the write query takes it: its type is the name of its relation definition.
 * A removed relation without one (stored data that doesn't match the model) is removed by its stored `type`.
 *
 * @param {ModelContext} context - The model context.
 * @param {ElementRelation} relation - The relation of the payload.
 * @returns {NodeUpdateObject["attach"][number]} The relationship.
 * @throws {ValidationError} If the relation definition is not in the model, or missing on a relation that isn't removed
 *   or has no RAMEN relationship type.
 */
function toEdge(context: ModelContext, relation: ElementRelation): NodeUpdateObject["attach"][number] {
  let type: string | undefined;

  if (relation.relationRef) {
    type = ModelRef.isQualified(relation.relationRef) ? context.model.getRelation(relation.relationRef)?.name : undefined;
  } else if (relation.status === "removed" && isRelationType(relation.type)) {
    type = relation.type;
  }

  if (!type) {
    throw new ValidationError(`Unknown relation ${String(relation.relationRef)} from ${relation.from} to ${relation.to}.`);
  }

  return { type, startUuid: relation.from, endUuid: relation.to };
}

/**
 * Converts a write payload into the changes of the write, as {@link buildSubgraphUpdateQuery} takes them. The labels of
 * created and updated nodes come from their `classifierRef`, their values are converted to Neo4j types (see
 * `convertNodeToNeo4jFormat`), the relationship types come from the `relationRef`s; the client sends no labels.
 * System attributes are stamped by the server, see `stampSystemAttributes`.
 *
 * @param {ModelContext} context - The model context.
 * @param {WritePayload} payload - The nodes (`created`, `modified`, `deleted`) and relations (`added`, `removed`), as
 *   parsed by `writePayloadSchema`.
 * @param {SystemStamp} stamp - The time and user of the write.
 * @returns {NodeUpdateObject} The changes, grouped by operation.
 * @throws {ValidationError} If a node or relation references unknown model elements, a value can't be converted, or a
 *   modified or deleted node has no fingerprint.
 */
export function toNodeChanges(context: ModelContext, payload: WritePayload, stamp: SystemStamp): NodeUpdateObject {
  const changes: NodeUpdateObject = { create: [], update: [], delete: [], remove: [], attach: [], fingerprints: new Map() };

  for (const node of payload.nodes) {
    if (node.status !== "created") {
      if (!node.fingerprint) {
        throw new ValidationError(`The ${node.status} node ${node.properties.uuid} has no fingerprint.`);
      }

      changes.fingerprints.set(node.properties.uuid, node.fingerprint);
    }

    if (node.status === "deleted") {
      changes.delete.push({ nodeLabels: [], properties: { uuid: node.properties.uuid } });
    } else {
      const stored: Node<object> = {
        nodeLabels: nodeLabelsOf(context, node),
        classifierRef: node.classifierRef,
        shapeRef: node.shapeRef,
        properties: node.properties,
      };

      const converted: Node<object> = convertNodeToNeo4jFormat(stored, context);
      const properties = converted.properties as Record<string, unknown>;
      const names: SystemAttributeNames = systemAttributeNamesOf(context, node);
      const stamped: Node<object> = { ...converted, properties: stampSystemAttributes(properties, names, node.status, stamp) };

      if (node.status === "created") {
        changes.create.push(stamped);
      } else {
        changes.update.push({ ...stamped, keep: [names.CREATED_AT, names.CREATED_BY].filter((name) => name !== undefined) });
      }
    }
  }

  for (const relation of payload.relations) {
    if (relation.status === "added") {
      changes.attach.push(toEdge(context, relation));
    } else {
      changes.remove.push(toEdge(context, relation));
    }
  }

  return changes;
}

/**
 * {@link orphanedDescendantsCypher} for annotations (along `HAS_ANNOTATION`).
 *
 * @param {string} rootsVariable - Name of the variable with the nodes to delete (a list of nodes).
 * @param {string} orphansVariable - Name of the variable the orphans (a list of nodes, without the roots) are returned in.
 * @returns {string} The `CALL` subquery.
 */
export function orphanedAnnotationsCypher(rootsVariable: string, orphansVariable: string): string {
  return orphanedDescendantsCypher(rootsVariable, orphansVariable, {
    relationType: HAS_ANNOTATION,
    direction: "outgoing",
    labelFilter: "+Annotation",
  });
}

/**
 * A Cypher subquery that finds the descendants losing their last owner when the given nodes are deleted. Deleting is
 * left to the caller.
 *
 * @param {string} rootsVariable - Name of the variable with the nodes to delete (a list of nodes).
 * @param {string} orphansVariable - Name of the variable the orphans (a list of nodes, without the roots) are returned in.
 * @param {Ownership} ownership - The relation that leads from an owner down to its descendants.
 * @returns {string} The `CALL` subquery.
 */
export function orphanedDescendantsCypher(rootsVariable: string, orphansVariable: string, ownership: Ownership): string {
  const { relationType, direction, labelFilter } = ownership;
  const relationshipFilter: string = direction === "outgoing" ? `${relationType}>` : `<${relationType}`;
  const ownerPattern: string = direction === "outgoing" ? `(owner)-[:${relationType}]->(n)` : `(n)-[:${relationType}]->(owner)`;
  const descendantsOf = (start: string, options: { includeStart: boolean }): string => `
          CALL apoc.path.subgraphNodes(${start}, {
            relationshipFilter: '${relationshipFilter}',
            labelFilter: '${labelFilter}',
            minLevel: ${options.includeStart ? 0 : 1},
            maxLevel: -1
          }) YIELD node`;

  return `
      CALL (${rootsVariable}) {
        // Candidates: all descendants of the roots
        CALL (${rootsVariable}) {
          UNWIND ${rootsVariable} AS root
          ${descendantsOf("root", { includeStart: false })}

          RETURN collect(DISTINCT node) AS candidates
        }

        // Shared roots: candidates with an owner that is not deleted
        WITH candidates, [n IN candidates WHERE NOT n IN ${rootsVariable} AND EXISTS {
          MATCH ${ownerPattern}
          WHERE NOT owner IN ${rootsVariable} + candidates
        }] AS sharedRoots

        // Shared roots and everything below them are kept
        CALL (sharedRoots) {
          UNWIND sharedRoots AS sharedRoot
          ${descendantsOf("sharedRoot", { includeStart: true })}

          RETURN collect(DISTINCT node) AS kept
        }

        RETURN [n IN candidates WHERE NOT n IN kept] AS ${orphansVariable}
      }
`;
}

/**
 * A Cypher query that writes the changes of a graph. It returns the uuids of:
 * - `missing`: modified nodes and relation ends that don't exist,
 * - `reclassified`: modified nodes that would get another classifier or shape,
 * - `cyclic`: start nodes of added `PART_OF` relations that would put a node below itself,
 * - `detached`: start nodes of removed `PART_OF` relations that no longer exist (changed since they were read),
 * - `neighboursOfDeleted`: the neighbours of deleted nodes and orphans,
 * - `deletedOrphans`: annotations without a carrier left (see {@link orphanedAnnotationsCypher}), deleted last.
 *
 * The caller rolls back on `missing`, `reclassified`, `cyclic` and `detached`. Parameters as {@link toNodeChanges} returns them.
 */
export function buildSubgraphUpdateQuery(): string {
  return `
  // Delete nodes and their relationships; the aggregation keeps one row when nothing is deleted
  CALL () {
      UNWIND $delete AS nodeToDelete

      MATCH ${baseNodePattern("n", "uuid: nodeToDelete.properties.uuid")}
      OPTIONAL MATCH (n)--${baseNodePattern("m")}
      OPTIONAL MATCH (n)-[:${HAS_ANNOTATION}]->(c:Annotation)

      WITH collect(DISTINCT n) AS deleted, collect(DISTINCT m.uuid) AS neighbours, collect(DISTINCT c.uuid) AS carried
      FOREACH (d IN deleted | DETACH DELETE d)

      RETURN neighbours AS neighboursOfDeleted, carried AS carriedByDeleted
  }

  // Create new nodes with dynamic labels
  CALL () {
      UNWIND $create AS nodeToCreate

      CREATE (n:$(nodeToCreate.nodeLabels))
      SET n = nodeToCreate.properties

      RETURN count(n) AS created
  }

  // A saved node must keep its classifier and shape: updated nodes with other labels or another annotation type
  CALL () {
      UNWIND $update AS nodeToUpdate

      MATCH ${baseNodePattern("n", "uuid: nodeToUpdate.properties.uuid")}
      WHERE 
        NOT apoc.coll.isEqualCollection(labels(n), nodeToUpdate.nodeLabels)
        // coalesce: comparing with a missing type gives null, which would let the change through
        OR (n:Annotation AND coalesce(n.type, '') <> coalesce(nodeToUpdate.properties.type, ''))

      RETURN collect(n.uuid) AS reclassified
  }

  // Update properties of existing nodes. CREATED_AT and CREATED_BY are the server's, so the stored ones are put back.
  CALL () {
      UNWIND $update AS nodeToUpdate

      MATCH ${baseNodePattern("n", "uuid: nodeToUpdate.properties.uuid")}
      WITH n, nodeToUpdate, properties(n) AS stored
      SET n = nodeToUpdate.properties
      FOREACH (name IN nodeToUpdate.keep | SET n[name] = stored[name])

      RETURN count(n) AS updated
  }

  // Remove relationships. A removed PART_OF that isn't there (anymore) means the element was moved or removed since it
  // was read, unless one of its ends is deleted by this write. The aggregation keeps one row when nothing is removed.
  CALL () {
      UNWIND $remove AS edge

      OPTIONAL MATCH ${baseNodePattern("start", "uuid: edge.startUuid")}-[r]->${baseNodePattern("end", "uuid: edge.endUuid")}
      WHERE type(r) = edge.type

      WITH edge, collect(r) AS matched
      FOREACH (r IN matched | DELETE r)

      WITH edge, matched, [node IN $delete | node.properties.uuid] AS deletedUuids
      RETURN collect(
          CASE
              WHEN edge.type = 'PART_OF' AND size(matched) = 0
                   AND NOT edge.startUuid IN deletedUuids AND NOT edge.endUuid IN deletedUuids
              THEN edge.startUuid
          END
      ) AS detached
  }

  // Create relationships
  CALL () {
      UNWIND $attach AS edge

      MATCH ${baseNodePattern("start", "uuid: edge.startUuid")}
      MATCH ${baseNodePattern("end", "uuid: edge.endUuid")}
      MERGE (start)-[rel:$(edge.type)]->(end)

      RETURN count(rel) AS attached
  }

  // Miso rule, not RAMEN (RAMEN allows cycles): added PART_OF relations must not put a node below itself
  CALL () {
      UNWIND [edge IN $attach WHERE edge.type = 'PART_OF'] AS edge

      MATCH ${baseNodePattern("start", "uuid: edge.startUuid")}
      MATCH ${baseNodePattern("end", "uuid: edge.endUuid")}
      WHERE EXISTS { (end)-[:PART_OF*1..]->(start) }

      RETURN collect(DISTINCT start.uuid) AS cyclic
  }

  // Modified nodes and ends of added relations that don't exist, before the orphans are deleted
  CALL () {
      UNWIND [node IN $update | node.properties.uuid] + [edge IN $attach | edge.startUuid] + [edge IN $attach | edge.endUuid] AS expectedUuid

      WITH DISTINCT expectedUuid
      WHERE NOT EXISTS { MATCH ${baseNodePattern("", "uuid: expectedUuid")} }

      RETURN collect(expectedUuid) AS missing
  }

  // Delete the orphans: candidates are the annotations that lost a carrier in this write
  WITH *, carriedByDeleted + [edge IN $remove WHERE edge.type = '${HAS_ANNOTATION}' | edge.endUuid] AS orphanCandidates

  CALL (orphanCandidates) {
      UNWIND orphanCandidates AS candidateUuid

      MATCH (a:Annotation {uuid: candidateUuid})
      WHERE NOT EXISTS { MATCH ()-[:${HAS_ANNOTATION}]->(a) }

      WITH collect(DISTINCT a) AS roots
      ${orphanedAnnotationsCypher("roots", "orphans")}
      WITH roots + orphans AS deletedOrphans

      CALL (deletedOrphans) {
        UNWIND deletedOrphans AS orphan

        MATCH (orphan)--${baseNodePattern("m")}

        RETURN collect(DISTINCT m.uuid) AS neighbours
      }

      WITH deletedOrphans, neighbours, [o IN deletedOrphans | o.uuid] AS deletedOrphanUuids
      FOREACH (o IN deletedOrphans | DETACH DELETE o)

      RETURN deletedOrphanUuids, neighbours AS neighboursOfOrphans
  }

  RETURN missing, reclassified, cyclic, detached, neighboursOfDeleted + neighboursOfOrphans AS neighboursOfDeleted, deletedOrphanUuids AS deletedOrphans
  `;
}
