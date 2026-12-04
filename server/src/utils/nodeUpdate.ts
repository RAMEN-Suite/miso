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

/** The relation from an owner down to the nodes it owns */
interface Ownership {
  relationType: RelationType;
  /** Seen from the owner */
  direction: "outgoing" | "incoming";
  /** An `apoc.path` label filter for the owned nodes */
  labelFilter: string;
}

/**
 * Converts a node for the write query: only labels and properties (the refs are not stored), with the values converted to
 * Neo4j types by the attributes of its classifier (Collections) or its annotation shape (annotations), and the selector
 * of an annotation as JSON string (see `toStoredSelector`). The values of Contents and Entities are stored as sent.
 */
function convertNodeToNeo4jFormat(node: Node<object>, context: ModelContext): Node<object> {
  const baseNodeRef: string | undefined = node.classifierRef ? getBaseNodeRef(context, node.classifierRef) : undefined;

  if (baseNodeRef === BASE_NODE_REF.Collection && node.classifierRef) {
    return {
      nodeLabels: node.nodeLabels,
      properties: toNeo4jTypes(context, node.properties, getNodeAttributes(context, node.classifierRef)),
    };
  } else if (baseNodeRef === BASE_NODE_REF.Annotation) {
    const shape: ModelAnnotationShape | undefined = node.shapeRef ? findShape(context, node.shapeRef) : undefined;
    const fields: ModelAttribute[] = shape ? getShapeProperties(shape) : [];

    return { nodeLabels: node.nodeLabels, properties: toStoredSelector(toNeo4jTypes(context, node.properties, fields)) };
  } else {
    return { nodeLabels: node.nodeLabels, properties: node.properties };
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
 * Converts a write payload into the changes of the write, with the values as sent. The labels of created and updated
 * nodes come from their `classifierRef`, the relationship types from the `relationRef`s; the client sends no labels.
 *
 * @param {ModelContext} context - The model context.
 * @param {WritePayload} payload - The nodes (`created`, `modified`, `deleted`) and relations (`added`, `removed`), as
 *   parsed by `writePayloadSchema`.
 * @returns {NodeUpdateObject} The changes, grouped by operation.
 * @throws {ValidationError} If a node or relation references unknown model elements.
 */
export function toNodeChanges(context: ModelContext, payload: WritePayload): NodeUpdateObject {
  const changes: NodeUpdateObject = { create: [], update: [], delete: [], remove: [], attach: [] };

  for (const node of payload.nodes) {
    if (node.status === "deleted") {
      changes.delete.push({ nodeLabels: [], properties: { uuid: node.properties.uuid } });
    } else {
      const stored: Node<object> = {
        nodeLabels: nodeLabelsOf(context, node),
        classifierRef: node.classifierRef,
        shapeRef: node.shapeRef,
        properties: node.properties,
      };

      (node.status === "created" ? changes.create : changes.update).push(stored);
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
 * Converts the values of created and updated nodes to Neo4j types, using the attributes of the model, for
 * {@link buildSubgraphUpdateQuery}.
 *
 * @param changes - The changes, as returned by {@link toNodeChanges}.
 * @param context - The model context, used to resolve the attributes of Annotation and Collection nodes.
 * @returns The changes with converted values.
 */
export function toNeo4jChanges(changes: NodeUpdateObject, context: ModelContext): NodeUpdateObject {
  return {
    ...changes,
    create: changes.create.map((node) => convertNodeToNeo4jFormat(node, context)),
    update: changes.update.map((node) => convertNodeToNeo4jFormat(node, context)),
  };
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
 * Returns a Cypher query string that executes a full CRUD update cycle for a graph. Returns the uuids of the modified
 * nodes and relation ends that don't exist (`missing`), of the modified nodes that would get another classifier or
 * shape (`reclassified`; for both the caller rolls back), of the neighbours the deleted nodes and orphans had
 * (`neighboursOfDeleted`) and of the deleted orphans (`deletedOrphans`).
 *
 * Orphans are annotations that lost their last carrier in the write, and the annotations below them (see
 * {@link orphanedAnnotationsCypher}). They are deleted last, so an annotation moved to another carrier is kept.
 *
 * Expected parameters: `$delete`, `$create`, `$update`, `$remove`, `$attach` — as produced by {@link toNodeChanges}
 * and {@link toNeo4jChanges}.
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
        OR (n:Annotation AND n.type <> nodeToUpdate.properties.type)

      RETURN collect(n.uuid) AS reclassified
  }

  // Update properties of existing nodes
  CALL () {
      UNWIND $update AS nodeToUpdate

      MATCH ${baseNodePattern("n", "uuid: nodeToUpdate.properties.uuid")}
      SET n = nodeToUpdate.properties

      RETURN count(n) AS updated
  }

  // Remove relationships
  CALL () {
      UNWIND $remove AS edge

      MATCH ${baseNodePattern("start", "uuid: edge.startUuid")}-[r]->${baseNodePattern("end", "uuid: edge.endUuid")}
      WHERE type(r) = edge.type

      DELETE r
  }

  // Create relationships with dynamic type
  CALL () {
      UNWIND $attach AS edge

      MATCH ${baseNodePattern("start", "uuid: edge.startUuid")}
      MATCH ${baseNodePattern("end", "uuid: edge.endUuid")}
      MERGE (start)-[rel:$(edge.type)]->(end)

      RETURN count(rel) AS attached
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

  RETURN missing, reclassified, neighboursOfDeleted + neighboursOfOrphans AS neighboursOfDeleted, deletedOrphanUuids AS deletedOrphans
  `;
}
