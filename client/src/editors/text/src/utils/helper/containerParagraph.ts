import { Node } from "@tiptap/pm/model";
import { DocAnnotation } from "../../models/types";
import {
  ModelAnnotationShape,
  ModelAttribute,
  familyRefOf,
  getAttributeConfig,
  getNodeAttributes,
  getShapeProperties,
  isEmptyValue,
} from "../../external";
import { getNativeTypeConfig, isNativeType } from "../../config/constants";
import type { TextConfigLookups } from "../../config/lookups";

/**
 * Whether the paragraph carries data of its own: a property value (of its shape or its annotation family, without the
 * RAMEN base attributes like `selector`, system attributes and editor-owned ones), references or block classifications.
 *
 * @param {Node} node - The paragraph.
 * @param {TextConfigLookups} lookups - What the editor reads from the config.
 * @returns {boolean} `true` if it has data, `false` otherwise.
 */
function hasData(node: Node, lookups: TextConfigLookups): boolean {
  const { context, getEditorOwnedProperties, getShapeOfNative } = lookups;
  const annotation: DocAnnotation | null | undefined = node.attrs._annotation;
  const blockClassifications: DocAnnotation[] = node.attrs._blockClassifications ?? [];

  if (blockClassifications.length > 0) {
    return true;
  }

  if (!annotation) {
    return false;
  }

  if (annotation.nodes.length > 0 || annotation.relations.length > 0) {
    return true;
  }

  const shape: ModelAnnotationShape | undefined = getShapeOfNative("paragraph");

  if (!shape) {
    return false;
  }

  const editorOwned: string[] = getEditorOwnedProperties("paragraph").map((p) => p.property);
  const familyAttributes: ModelAttribute[] = getNodeAttributes(context, familyRefOf(shape), true).filter(
    (entry: ModelAttribute) => getAttributeConfig(context, entry)?.system === undefined,
  );

  return [...getShapeProperties(shape), ...familyAttributes]
    .map((entry: ModelAttribute) => entry.attribute.name)
    .some((name: string) => !editorOwned.includes(name) && !isEmptyValue(annotation.node.properties[name]));
}

/**
 * Whether the node is a block container below the top level (e.g. a table cell or list item), which ProseMirror only
 * allows to hold text in a paragraph.
 *
 * @param {Node | null} node - The node.
 * @returns {boolean} `true` if it is such a container, `false` otherwise (also for the document itself).
 */
function isBlockContainer(node: Node | null): node is Node {
  const native: string | undefined = node?.type.name;

  return native !== undefined && isNativeType(native) && getNativeTypeConfig(native).contains.includes("paragraph");
}

/**
 * Whether the paragraph is only a container and therefore not saved: the only block of a table cell or list item,
 * without data of its own. A saved one becomes a container again once its data is removed.
 *
 * @param {Node} node - The node.
 * @param {Node | null} parent - The node's parent.
 * @param {TextConfigLookups} lookups - What the editor reads from the config.
 * @returns {boolean} `true` if it is a container paragraph, `false` otherwise (also for other nodes).
 */
export function isContainerParagraph(node: Node, parent: Node | null, lookups: TextConfigLookups): boolean {
  return node.type.name === "paragraph" && isBlockContainer(parent) && parent.childCount === 1 && !hasData(node, lookups);
}
