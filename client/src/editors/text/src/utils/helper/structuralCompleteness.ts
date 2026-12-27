import { Node } from "@tiptap/pm/model";
import { DocAnnotation, IncompleteStructuralNode } from "../../models/types";
import {
  EditNode,
  ModelAnnotationShape,
  ModelAttribute,
  getClassifierRef,
  getMissingReferences,
  getShapeProperties,
  isEmptyValue,
  referencesOf,
  validateValue,
} from "../../external";
import { isNativeType } from "../../config/constants";
import type { TextConfigLookups } from "../../config/lookups";
import { annotationToGraph } from "./annotationHelper";
import { isContainerParagraph } from "./containerParagraph";

/**
 * Finds the structural nodes whose annotation can't be saved as it is, see {@linkcode getProblems}. Container
 * paragraphs aren't saved, so they are left out (see {@linkcode isContainerParagraph}).
 *
 * @param {Node} doc - The document.
 * @param {TextConfigLookups} lookups - What the editor reads from the config.
 * @returns {IncompleteStructuralNode[]} The incomplete nodes in document order.
 */
export function findIncompleteStructuralNodes(doc: Node, lookups: TextConfigLookups): IncompleteStructuralNode[] {
  const result: IncompleteStructuralNode[] = [];

  doc.descendants((node: Node, _pos: number, parent: Node | null) => {
    if (isContainerParagraph(node, parent, lookups)) {
      return;
    }

    const problems: string[] = getProblems(node, lookups);

    if (problems.length === 0 || !node.attrs.uuid) {
      return;
    }

    result.push({
      uuid: node.attrs.uuid,
      type: (node.attrs._annotation as DocAnnotation).node.properties.type,
      blockUuid: node.isBlock ? node.attrs.uuid : (parent?.attrs.uuid ?? node.attrs.uuid),
      problems,
    });
  });

  return result;
}

/**
 * Returns why the annotation of a structural node (paragraph, line break, ...) can't be saved as it is: missing or
 * invalid property values and missing required references. Editor-owned properties (e.g. heading level) are left out,
 * since they are taken from the node on save.
 *
 * @param {Node} node - The node.
 * @param {TextConfigLookups} lookups - What the editor reads from the config.
 * @returns {string[]} The reasons, e.g. `missing attribute value for n`; empty if the node is complete or has no annotation.
 */
function getProblems(node: Node, lookups: TextConfigLookups): string[] {
  const { context, getEditorOwnedProperties, getShapeOfNative } = lookups;
  const native: string = node.type.name;
  const annotation: DocAnnotation | null | undefined = node.attrs._annotation;

  if (!isNativeType(native) || !annotation) {
    return [];
  }

  const shape: ModelAnnotationShape | undefined = getShapeOfNative(native);

  if (!shape) {
    return [];
  }

  const editorOwned: string[] = getEditorOwnedProperties(native).map((p) => p.property);
  const properties: Record<string, unknown> = annotation.node.properties;
  const propertyProblems: string[] = getShapeProperties(shape)
    .filter((entry: ModelAttribute) => !editorOwned.includes(entry.attribute.name))
    .flatMap((entry: ModelAttribute) => {
      const name: string = entry.attribute.name;
      const errors: string[] = validateValue(context, entry, properties[name]);

      if (errors.length === 0) {
        return [];
      }

      return isEmptyValue(properties[name])
        ? [`missing attribute value for ${name}`]
        : [`invalid attribute value for ${name} (${errors.join("; ")})`];
    });

  const uuid: string = annotation.node.properties.uuid;
  const references: EditNode[] = uuid ? referencesOf(annotationToGraph({ ...annotation, status: "unchanged" }), uuid) : [];
  const referencedRefs: string[] = references.flatMap((reference) => getClassifierRef(context, reference) ?? []);
  const hasMissingReferences: boolean = getMissingReferences(context, shape, referencedRefs).length > 0;

  return hasMissingReferences ? [...propertyProblems, "missing required references"] : propertyProblems;
}
