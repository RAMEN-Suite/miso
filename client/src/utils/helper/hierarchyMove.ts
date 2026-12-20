import type { EditGraph, HierarchyNode, HierarchyPath, ModelContext } from "../../models/types";
import { addExistingNode, addRelation, toGraphNode } from "./editGraph";
import { canBePartOf, getBaseNodeLabel, getClassifierRef, resolveRelationRef } from "./modelHelper";
import { relationRefOf } from "./writePayload";

/**
 * Moving hierarchy items to another parent, or linking them to an additional one: the model checks and the graph of the
 * write. Independent of how it is triggered (drag and drop, cut and paste).
 *
 * @packageDocumentation
 */

/** Items of one listing moved together, and their parent. No column index: the columns may change before a paste. */
export interface HierarchyMove {
  items: HierarchyNode[];
  /** The parent the items are listed under, `null` for the top level */
  sourceParent: HierarchyNode | null;
}

/** Where items are moved to */
export interface HierarchyMoveTarget {
  /** The new parent Collection, `null` for the top level */
  parent: HierarchyNode | null;
  /** The column the target is shown in: the parent's column for an item, the listing column for a column background */
  columnIndex: number;
}

/**
 * Whether all items may be linked to the target as an additional parent: like {@linkcode canMoveTo}, but only from a
 * Collection into a Collection (the top level is no parent). Other parents the items already have are left to the
 * server, which keeps one relation.
 *
 * @param {ModelContext} context - The model context.
 * @param {HierarchyMove} move - The items and where they are listed.
 * @param {HierarchyMoveTarget} target - The additional parent.
 * @param {HierarchyPath} path - The current hierarchy path.
 * @returns {boolean} `true` if the link is allowed.
 */
export function canLinkTo(context: ModelContext, move: HierarchyMove, target: HierarchyMoveTarget, path: HierarchyPath): boolean {
  return move.sourceParent !== null && target.parent !== null && canMoveTo(context, move, target, path);
}

/**
 * Whether all items may move to the target: the model allows each there (see {@linkcode canBePartOf}), and the target
 * is a Collection other than the source, not a moved item and not shown below one. The top level takes no items with
 * another parent (a move replaces only one). Cycles through hidden items are left to the server.
 *
 * @param {ModelContext} context - The model context.
 * @param {HierarchyMove} move - The items and where they come from.
 * @param {HierarchyMoveTarget} target - Where they go.
 * @param {HierarchyPath} path - The current hierarchy path.
 * @returns {boolean} `true` if the move is allowed.
 */
export function canMoveTo(context: ModelContext, move: HierarchyMove, target: HierarchyMoveTarget, path: HierarchyPath): boolean {
  const targetUuid: string | null = target.parent?.properties.uuid ?? null;
  const isMoved = (node: HierarchyNode | undefined): boolean =>
    !!node && move.items.some((item) => item.properties.uuid === node.properties.uuid);

  if (
    move.items.length === 0 ||
    targetUuid === (move.sourceParent?.properties.uuid ?? null) ||
    isMoved(target.parent ?? undefined)
  ) {
    return false;
  }

  // The path items left of the target's column are its ancestors
  if (path.slice(0, target.columnIndex).some(isMoved)) {
    return false;
  }

  if (!target.parent && move.items.some((item) => (item.meta?.parentCount ?? 0) > 1)) {
    return false;
  }

  let parentRef: string | null = null;

  if (target.parent) {
    parentRef = getClassifierRef(context, target.parent);

    if (!parentRef || getBaseNodeLabel(context, target.parent) !== "Collection") {
      return false;
    }
  }

  // Once per type: called on every dragover
  const itemRefs = new Set<string | null>(move.items.map((item) => getClassifierRef(context, item)));

  return [...itemRefs].every((itemRef) => itemRef !== null && canBePartOf(context, itemRef, parentRef));
}

/**
 * Whether two move targets are the same: the same parent in the same column.
 *
 * @param {HierarchyMoveTarget} a - A target.
 * @param {HierarchyMoveTarget} b - Another target.
 * @returns {boolean} `true` if they are the same.
 */
export function isSameMoveTarget(a: HierarchyMoveTarget, b: HierarchyMoveTarget): boolean {
  return a.columnIndex === b.columnIndex && a.parent?.properties.uuid === b.parent?.properties.uuid;
}

/**
 * The graph of a link: the items and the new parent as `unchanged` nodes and each item's `PART_OF` to the new parent
 * `added`. The current parents stay.
 *
 * @param {ModelContext} context - The model context.
 * @param {HierarchyMove} move - The items, checked with {@linkcode canLinkTo}.
 * @param {HierarchyNode} parent - The additional parent.
 * @returns {EditGraph} The graph to save.
 * @throws {Error} If an item's type can't be resolved.
 */
export function toLinkGraph(context: ModelContext, move: HierarchyMove, parent: HierarchyNode): EditGraph {
  return toMoveGraph(context, { ...move, sourceParent: null }, parent);
}

/**
 * The graph of a move: the items and both parents as `unchanged` nodes, each item's `PART_OF` to the source parent
 * `removed` and one to the new parent `added`. Other parents of the items stay.
 *
 * @param {ModelContext} context - The model context.
 * @param {HierarchyMove} move - The items and where they come from, checked with {@linkcode canMoveTo}.
 * @param {HierarchyNode | null} parent - The new parent, `null` for the top level.
 * @returns {EditGraph} The graph to save.
 * @throws {Error} If an item's type can't be resolved.
 */
export function toMoveGraph(context: ModelContext, move: HierarchyMove, parent: HierarchyNode | null): EditGraph {
  const graph: EditGraph = { nodes: [], relations: [] };
  const sourceParentRef: string | null = move.sourceParent ? getClassifierRef(context, move.sourceParent) : null;
  const parentRef: string | null = parent ? getClassifierRef(context, parent) : null;

  for (const node of [move.sourceParent, parent, ...move.items]) {
    if (node) {
      addExistingNode(graph, toGraphNode(context, node));
    }
  }

  for (const item of move.items) {
    const itemRef: string | null = getClassifierRef(context, item);

    if (!itemRef) {
      throw new Error(`The type of ${item.properties.uuid} can't be resolved, so it can't be moved.`);
    }

    if (move.sourceParent) {
      // A stored relation; without a resolvable definition, the server removes it by its type
      graph.relations.push({
        status: "removed",
        from: item.properties.uuid,
        relationRef: sourceParentRef ? resolveRelationRef(context, itemRef, "PART_OF", sourceParentRef).ref : null,
        type: "PART_OF",
        to: move.sourceParent.properties.uuid,
      });
    }

    if (parent && parentRef) {
      addRelation(graph, {
        from: item.properties.uuid,
        relationRef: relationRefOf(context, itemRef, "PART_OF", parentRef),
        type: "PART_OF",
        to: parent.properties.uuid,
      });
    }
  }

  return graph;
}
