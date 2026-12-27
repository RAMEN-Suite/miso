import { DOMSerializer, Node as DocNode, Schema } from "@tiptap/pm/model";
import {
  createTextPositionSelector,
  shapeRefOf,
  useConfigStore,
  type Annotation,
  type ModelAnnotationShape,
  type TextPositionSelector,
} from "./external";
import { createConfigLookups } from "./config/lookups";
import StandoffConverter from "./services/standoffConverter";
import { getTextEditorSchema, type TextEditorContent } from "./textEditor";

/** A read-only rendering of the beginning of a text */
export interface TextPreview {
  /** The shown part, built from its structural annotations only. Not in the document until the host mounts it. */
  element: HTMLElement;
  /** Whether the text continues after the shown part */
  isTruncated: boolean;
}

/**
 * Fits the annotations into a text cut at `cut`: annotations starting after it are dropped, annotations reaching
 * beyond it are shortened (as copies, the given ones are left untouched).
 *
 * @param {Annotation[]} annotations The annotations of the full text
 * @param {number} cut The exclusive end index of the cut text
 * @returns {Annotation[]} The annotations within the cut text
 */
function clipAnnotations(annotations: Annotation[], cut: number): Annotation[] {
  return annotations
    .filter((a) => a.node.properties.selector.start < cut)
    .map((a) => {
      if (a.node.properties.selector.end < cut) {
        return a;
      }

      const selector: TextPositionSelector = createTextPositionSelector(a.node.properties.selector.start, cut - 1);

      return { ...a, node: { ...a.node, properties: { ...a.node.properties, selector } } };
    });
}

/**
 * Renders a read-only preview of the beginning of a text, as the editor's schema renders it.
 *
 * Only structural annotations (paragraphs, headings, lists, tables, line breaks) are used, all others are ignored, so
 * passing only those (see {@linkcode getTextPreviewShapeRefs}) is enough.
 * Long texts are cut after about `maxLength` characters, see {@linkcode findCutIndex}.
 *
 * @param {TextEditorContent} content The full text and its annotations
 * @param {number} maxLength Number of characters to show at most (roughly)
 * @returns {TextPreview} The rendered preview and whether the text was cut
 */
export function createTextPreview({ text, annotations }: TextEditorContent, maxLength: number): TextPreview {
  const { getAnnotationRepresentation, getAnnotationShape } = useConfigStore();
  const schema: Schema = getTextEditorSchema();
  const structural: Annotation[] = annotations.filter((a) => {
    const shape: ModelAnnotationShape | undefined = getAnnotationShape(a.node);

    return shape !== undefined && getAnnotationRepresentation(shape) === "structure";
  });

  const cut: number = findCutIndex(text, structural, maxLength, schema);
  const isTruncated: boolean = cut < text.length;

  const converter = new StandoffConverter(
    { text: text.slice(0, cut), annotations: isTruncated ? clipAnnotations(structural, cut) : structural },
    schema,
    createConfigLookups(useConfigStore().getModelContext()),
  );
  const doc: DocNode = schema.nodeFromJSON(converter.getData().tipTapJson);
  const element: HTMLElement = document.createElement("div");

  element.className = "tiptap-editor-pane";
  element.append(DOMSerializer.fromSchema(schema).serializeFragment(doc.content));

  return { element, isTruncated };
}

/**
 * Finds the index the preview text ends at (exclusive).
 *
 * The cut is moved from `maxLength` to the end of the paragraph or heading it falls into, so the last shown block is
 * complete. A very long block is still cut at twice `maxLength`.
 *
 * @param {string} text The full text
 * @param {Annotation[]} structural The structural annotations of the text
 * @param {number} maxLength Number of characters to show at most (roughly)
 * @param {Schema} schema The editor schema, tells which types are text blocks
 * @returns {number} The exclusive end index of the shown text
 */
function findCutIndex(text: string, structural: Annotation[], maxLength: number, schema: Schema): number {
  if (text.length <= maxLength) {
    return text.length;
  }

  const lastIndex: number = maxLength - 1;
  const textBlock: Annotation | undefined = structural.find(
    (a) =>
      schema.nodes[nativeTypeOf(a) ?? ""]?.isTextblock &&
      a.node.properties.selector.start <= lastIndex &&
      a.node.properties.selector.end >= lastIndex,
  );

  const blockEnd: number = textBlock ? textBlock.node.properties.selector.end + 1 : maxLength;

  return Math.min(blockEnd, maxLength * 2, text.length);
}

/**
 * Returns the refs of the annotation shapes a text preview is built from (all structural ones), e.g. to fetch only
 * those.
 *
 * @returns {string[]} The shape refs
 */
export function getTextPreviewShapeRefs(): string[] {
  return useConfigStore()
    .getNativeShapes()
    .map(({ shape }) => shapeRefOf(shape));
}

/**
 * Returns the native type of an annotation's shape.
 *
 * @param {Annotation} annotation The annotation
 * @returns {string | undefined} The native type, `undefined` if the annotation has no shape mapped to one
 */
function nativeTypeOf(annotation: Annotation): string | undefined {
  const { getAnnotationShape, getNativeType } = useConfigStore();
  const shape: ModelAnnotationShape | undefined = getAnnotationShape(annotation.node);

  return shape ? getNativeType(shape) : undefined;
}
