import { Node } from "@tiptap/pm/model";
import { DocAnnotation, IncompleteStructuralNode } from "../../models/types";
import {
  EditNode,
  ModelAnnotationShape,
  ModelAttribute,
  getShapeProperties,
  isEmptyValue,
  referencesOf,
  useConfigStore,
  validateValue,
} from "../../external";
import { isNativeType } from "../../config/constants";
import { annotationToGraph } from "./annotationHelper";
import { isContainerParagraph } from "./containerParagraph";

const { getEditorOwnedProperties, getMissingAnnotationReferences, getModelContext, getShapeOfNative } = useConfigStore();

/**
 * Finds the structural nodes whose annotation can't be saved as it is, see {@linkcode getProblems}. Container
 * paragraphs aren't saved, so they are left out (see {@linkcode isContainerParagraph}).
 *
 * @param {Node} doc - The document.
 * @returns {IncompleteStructuralNode[]} The incomplete nodes in document order.
 */
export function findIncompleteStructuralNodes(doc: Node): IncompleteStructuralNode[] {
  const result: IncompleteStructuralNode[] = [];

  doc.descendants((node: Node, _pos: number, parent: Node | null) => {
    if (isContainerParagraph(node, parent)) {
      return;
    }

    const problems: string[] = getProblems(node);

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
 * @returns {string[]} The reasons, e.g. `missing attribute value for n`; empty if the node is complete or has no annotation.
 */
function getProblems(node: Node): string[] {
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
      const errors: string[] = validateValue(getModelContext(), entry, properties[name]);

      if (errors.length === 0) {
        return [];
      }

      return isEmptyValue(properties[name])
        ? [`missing attribute value for ${name}`]
        : [`invalid attribute value for ${name} (${errors.join("; ")})`];
    });

  const uuid: string = annotation.node.properties.uuid;
  const references: EditNode[] = uuid ? referencesOf(annotationToGraph({ ...annotation, status: "unchanged" }), uuid) : [];
  const hasMissingReferences: boolean = getMissingAnnotationReferences(annotation.node, references).length > 0;

  return hasMissingReferences ? [...propertyProblems, "missing required references"] : propertyProblems;
}
