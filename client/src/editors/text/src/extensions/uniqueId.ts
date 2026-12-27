import { UniqueID, type UniqueIDOptions } from "@tiptap/extension-unique-id";
import { EditorState, Plugin, PluginKey, Transaction } from "@tiptap/pm/state";
import { Node } from "@tiptap/pm/model";
import { ModelAnnotationShape, shapeRefOf } from "../external";
import { createDefaultDocAnnotation } from "../utils/helper/annotationHelper";
import { isNativeType } from "../config/constants";
import { type TextConfigLookups } from "../config/lookups";

interface UniqueIDWithReuseCheckOptions extends UniqueIDOptions {
  /** The editor's config lookups, for the annotation shapes mapped to node types */
  lookups: TextConfigLookups;
}

/**
 * The ref of the annotation shape mapped to the node's type, or the type name for nodes without a shape.
 *
 * @param {Node} node - The node.
 * @param {TextConfigLookups} lookups - The editor's config lookups.
 * @returns {string} The shape ref or type name.
 */
function shapeKeyOf(node: Node, { getShapeOfNative }: TextConfigLookups): string {
  const native: string = node.type.name;
  const shape: ModelAnnotationShape | undefined = isNativeType(native) ? getShapeOfNative(native) : undefined;

  return shape ? shapeRefOf(shape) : native;
}

/**
 * Gives a node a new id and, if it is a structural node, a new `_annotation`, if its id is reused:
 * - The id already occurs earlier in the document. Such duplicates are copies of a node with all its attributes (e.g. a
 *   split table cell); with the same id, only one of them would be saved. The first occurrence keeps id and annotation.
 * - The node's shape changed, e.g. a paragraph converted to a heading (which copies all attributes). A different shape
 *   is a different annotation, so nothing of the old one is kept.
 *
 * @param {readonly Transaction[]} transactions - The transactions that were just applied.
 * @param {EditorState} oldState - The state before the transactions.
 * @param {EditorState} newState - The state after the transactions.
 * @param {UniqueIDWithReuseCheckOptions} options - The options of the extension (id attribute, generator and lookups).
 * @returns {Transaction | null} A transaction fixing the reused ids, or `null` if there are none.
 */
function fixReusedIds(
  transactions: readonly Transaction[],
  oldState: EditorState,
  newState: EditorState,
  options: UniqueIDWithReuseCheckOptions,
): Transaction | null {
  if (!transactions.some((transaction) => transaction.docChanged)) {
    return null;
  }

  const { attributeName, generateID, lookups } = options;
  const { tr } = newState;
  const seen = new Set<unknown>();
  const oldShapeKeys = new Map<unknown, string>();

  oldState.doc.descendants((node: Node) => {
    const id: unknown = node.attrs[attributeName] ?? null;

    if (id !== null) {
      oldShapeKeys.set(id, shapeKeyOf(node, lookups));
    }
  });

  newState.doc.descendants((node: Node, pos: number) => {
    const id: unknown = node.attrs[attributeName] ?? null;

    if (id === null) {
      return;
    }

    const isDuplicate: boolean = seen.has(id);
    const hasNewShape: boolean = oldShapeKeys.has(id) && oldShapeKeys.get(id) !== shapeKeyOf(node, lookups);

    seen.add(id);

    if (!isDuplicate && !hasNewShape) {
      return;
    }

    // The annotation belongs to the original (or to the old shape), so the node gets a new one
    const native: string = node.type.name;
    const shape: ModelAnnotationShape | undefined = isNativeType(native) ? lookups.getShapeOfNative(native) : undefined;
    const newAnnotation = shape ? { _annotation: createDefaultDocAnnotation(shape) } : {};

    tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      [attributeName]: generateID({ node, pos }),
      ...newAnnotation,
    });
  });

  return tr.docChanged ? tr : null;
}

/**
 * Tiptap's UniqueID extension with an additional check for reused ids, see {@linkcode fixReusedIds}. UniqueID only
 * renames duplicates in some cases, so copies of nodes can keep the id of the original, e.g. table cells created by
 * `splitCell` (prosemirror-tables copies all attributes of the original cell). And converting a node to another type
 * keeps all its attributes.
 */
export const UniqueIDWithReuseCheck = UniqueID.extend<UniqueIDWithReuseCheckOptions>({
  addProseMirrorPlugins() {
    const options: UniqueIDWithReuseCheckOptions = this.options;

    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        key: new PluginKey("uniqueIdReuseCheck"),
        appendTransaction: (transactions, oldState, newState) => fixReusedIds(transactions, oldState, newState, options),
      }),
    ];
  },
});
