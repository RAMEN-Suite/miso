import { Node, ResolvedPos } from "@tiptap/pm/model";
import { BlockClassificationRange, DocAnnotation, ToCItem } from "../../models/types";
import { isNativeType } from "../../config/constants";
import type { TextConfigLookups } from "../../config/lookups";

/**
 * Recursively builds a tree of {@link ToCItem} nodes from a ProseMirror node's block children.
 *
 * Items are frozen, so Vue (and other proxy-based reactivity) never wraps them.
 *
 * @param node - The ProseMirror node whose block children to traverse.
 * @param contentStartPos - Absolute document position where `node`'s content begins.
 *   For the document root this is `0`; for any other block node it is `nodePos + 1`
 *   (skipping the opening token). Only used as fallback key for nodes without a uuid.
 * @param cache - ToC items by the ProseMirror node they were built from. ProseMirror reuses unchanged node objects
 *   across transactions, so a cache hit returns the identical item (and subtree), which lets the ToC skip
 *   re-rendering it. Filled with the newly built items.
 * @param lookups - What the editor reads from the config, for the annotation types of the nodes.
 */
export function buildDocChildren(
  node: Node,
  contentStartPos: number,
  cache: WeakMap<Node, ToCItem>,
  lookups: TextConfigLookups,
): ToCItem[] {
  const result: ToCItem[] = [];

  node.forEach((child: Node, offset: number) => {
    if (!child.isBlock) {
      return;
    }

    const cached: ToCItem | undefined = cache.get(child);

    if (cached) {
      result.push(cached);
      return;
    }

    const childPos: number = contentStartPos + offset;

    const item: ToCItem = Object.freeze({
      key: child.attrs.uuid ?? childPos.toString(),
      data: {
        text: child.textContent ?? "",
        nodeType: child.type.name,
        type: (isNativeType(child.type.name) ? lookups.getShapeOfNative(child.type.name)?.type : undefined) ?? child.type.name,
        level: child.attrs.level ?? null,
        _annotation: child.attrs._annotation,
        _blockClassifications: child.attrs._blockClassifications ?? [],
      },
      children: buildDocChildren(child, childPos + 1, cache, lookups),
    });

    cache.set(child, item);
    result.push(item);
  });

  return result;
}

/**
 * Builds a nested {@link ToCItem} tree representing the full block structure of a ProseMirror document.
 *
 * Items carry no positions; use `findNodePosByUuid` with the item's key to navigate to a node.
 *
 * @param doc - The ProseMirror document node (`editor.state.doc`).
 * @param cache - Items of previous builds, see {@link buildDocChildren}.
 * @param lookups - What the editor reads from the config.
 */
export function buildDocStructure(doc: Node, cache: WeakMap<Node, ToCItem>, lookups: TextConfigLookups): ToCItem[] {
  // doc has no opening token, so its content starts at position 0
  const structure: ToCItem[] = buildDocChildren(doc, 0, cache, lookups);

  return structure;
}

/**
 * Collects the document range of every block classification, from the first block it wraps to the last.
 *
 * @param {Node} doc - The ProseMirror document node (`editor.state.doc`).
 * @returns {BlockClassificationRange[]} One range per block classification uuid.
 */
export function getBlockClassificationRanges(doc: Node): BlockClassificationRange[] {
  const uuidMap = new Map<string, BlockClassificationRange>();

  doc.descendants((node, pos) => {
    const blockClassifications: DocAnnotation[] = node.attrs._blockClassifications ?? [];

    blockClassifications.forEach((block) => {
      const { type, uuid } = block.node.properties;

      const existing: BlockClassificationRange | undefined = uuidMap.get(uuid);

      if (existing) {
        existing.endPos = pos + (node.nodeSize - 1);
      } else {
        uuidMap.set(uuid, { startPos: pos, endPos: pos + (node.nodeSize - 1), type, uuid });
      }
    });
  });

  return [...uuidMap.values()];
}

/**
 * Returns the ToC keys of the blocks a range touches, including the blocks around it (e.g. table, row, cell). Keys
 * follow {@link buildDocChildren}: the uuid, else the position before the block.
 *
 * A range starting between blocks (e.g. set by navigating to a block) also counts the block right after it.
 *
 * @param {ResolvedPos} $from - The start of the range, e.g. the selection's `$from`
 * @param {ResolvedPos} $to - The end of the range, the same as `$from` for a cursor
 * @returns {Set<string>} The keys of the blocks.
 */
export function getBlockKeysBetween($from: ResolvedPos, $to: ResolvedPos): Set<string> {
  const keys = new Set<string>();

  for (let depth = 1; depth <= $from.depth; depth++) {
    keys.add($from.node(depth).attrs.uuid ?? $from.before(depth).toString());
  }

  const nodeAfter: Node | null = $from.nodeAfter;

  if (!$from.parent.isTextblock && nodeAfter?.isBlock) {
    keys.add(nodeAfter.attrs.uuid ?? $from.pos.toString());
  }

  $from.doc.nodesBetween($from.pos, $to.pos, (node: Node, pos: number) => {
    if (!node.isBlock) {
      return false;
    }

    keys.add(node.attrs.uuid ?? pos.toString());
  });

  return keys;
}

/**
 * Returns the keys of the given item and of all items below it.
 *
 * @param {ToCItem} item - The item.
 * @returns {string[]} The keys, the item's own first.
 */
export function getSubtreeKeys(item: ToCItem): string[] {
  return [item.key, ...item.children.flatMap(getSubtreeKeys)];
}
