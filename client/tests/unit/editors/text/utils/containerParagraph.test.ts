import { getSchema } from "@tiptap/core";
import { Node, Schema } from "@tiptap/pm/model";
import { beforeAll, describe, expect, test } from "vitest";
import { createExtensions } from "../../../../../src/editors/text/src";
import { DocAnnotation, TiptapNode } from "../../../../../src/editors/text/src/models/types";
import { isContainerParagraph } from "../../../../../src/editors/text/src/utils/helper/containerParagraph";
import { createConfigLookups, type TextConfigLookups } from "../../../../../src/editors/text/src/config/lookups";
import { useConfigStore } from "../../../../../src/store/config";
import { testConfig, testFamilyRef, testShapeRefByType } from "../../../../fixtures/config";

/** A paragraph in a document, with its parent. */
interface ParagraphInDoc {
  node: Node;
  parent: Node | null;
}

let schema: Schema;
let lookups: TextConfigLookups;

// The schema after the config, since the structural nodes only get their `_annotation` attribute for configured shapes
beforeAll(() => {
  useConfigStore().initializeConfig(testConfig);
  schema = getSchema(createExtensions({ getAppearance: () => undefined }));
  lookups = createConfigLookups(useConfigStore().getModelContext());
});

/**
 * A stored-like annotation of the given type, with the given extra properties and references.
 *
 * @param {string} type - The annotation type, e.g. `p`.
 * @param {Record<string, unknown>} [properties] - Properties besides `type`.
 * @param {DocAnnotation["nodes"]} [nodes] - The referenced nodes.
 * @returns {DocAnnotation} The annotation.
 */
function annotationOf(type: string, properties: Record<string, unknown> = {}, nodes: DocAnnotation["nodes"] = []): DocAnnotation {
  return {
    node: {
      properties: { type, ...properties },
      nodeLabels: ["Annotation"],
      shapeRef: testShapeRefByType[type],
      classifierRef: testFamilyRef,
    } as DocAnnotation["node"],
    nodes,
    relations: [],
  };
}

/**
 * Builds the document and returns its paragraphs with their parents, in document order.
 *
 * @param {TiptapNode[]} content - The blocks of the document.
 * @returns {ParagraphInDoc[]} The paragraphs.
 */
function paragraphsOf(content: TiptapNode[]): ParagraphInDoc[] {
  const paragraphs: ParagraphInDoc[] = [];

  schema.nodeFromJSON({ type: "doc", content }).descendants((node: Node, _pos: number, parent: Node | null) => {
    if (node.type.name === "paragraph") {
      paragraphs.push({ node, parent });
    }
  });

  return paragraphs;
}

/**
 * A paragraph with the given text and attributes.
 *
 * @param {string} text - The text.
 * @param {TiptapNode["attrs"]} [attrs] - The attributes, e.g. `_annotation`.
 * @returns {TiptapNode} The paragraph.
 */
function paragraph(text: string, attrs: TiptapNode["attrs"] = {}): TiptapNode {
  return { type: "paragraph", attrs: { uuid: crypto.randomUUID(), ...attrs }, content: [{ type: "text", text }] };
}

/**
 * A table with one row of one cell that holds the given blocks.
 *
 * @param {TiptapNode[]} blocks - The blocks of the cell.
 * @returns {TiptapNode} The table.
 */
function tableWithCell(blocks: TiptapNode[]): TiptapNode {
  return { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: blocks }] }] };
}

/**
 * Whether the only paragraph in the document is a container paragraph.
 *
 * @param {TiptapNode[]} content - The blocks of the document.
 * @returns {boolean} The result of {@linkcode isContainerParagraph}.
 */
function isOnlyParagraphContainer(content: TiptapNode[]): boolean {
  const [{ node, parent }] = paragraphsOf(content);

  return isContainerParagraph(node, parent, lookups);
}

describe("isContainerParagraph", () => {
  test("is true for the only paragraph of a table cell without data", () => {
    expect(isOnlyParagraphContainer([tableWithCell([paragraph("cell")])])).toBe(true);
  });

  test("is true for the only paragraph of a list item without data", () => {
    const list: TiptapNode = { type: "bulletList", content: [{ type: "listItem", content: [paragraph("item")] }] };

    expect(isOnlyParagraphContainer([list])).toBe(true);
  });

  test("is false for a paragraph on the top level", () => {
    expect(isOnlyParagraphContainer([paragraph("top")])).toBe(false);
  });

  test("is false for paragraphs that share their cell, since the boundary between them can't be recovered", () => {
    const paragraphs: ParagraphInDoc[] = paragraphsOf([tableWithCell([paragraph("one"), paragraph("two")])]);

    expect(paragraphs.map(({ node, parent }) => isContainerParagraph(node, parent, lookups))).toEqual([false, false]);
  });

  test("is false for a paragraph next to a list in its cell", () => {
    const list: TiptapNode = { type: "bulletList", content: [{ type: "listItem", content: [paragraph("item")] }] };
    const [cellParagraph] = paragraphsOf([tableWithCell([paragraph("cell"), list])]);

    expect(isContainerParagraph(cellParagraph.node, cellParagraph.parent, lookups)).toBe(false);
  });

  test("is false for a paragraph with a property value of its annotation family", () => {
    const attrs: TiptapNode["attrs"] = { _annotation: annotationOf("p", { note: "kept" }) };

    expect(isOnlyParagraphContainer([tableWithCell([paragraph("cell", attrs)])])).toBe(false);
  });

  test("is true for a paragraph with an empty property value", () => {
    const attrs: TiptapNode["attrs"] = { _annotation: annotationOf("p", { note: "" }) };

    expect(isOnlyParagraphContainer([tableWithCell([paragraph("cell", attrs)])])).toBe(true);
  });

  test("is true for a paragraph that only has the RAMEN base properties", () => {
    const selector = { type: "TextPositionSelector", start: 0, end: 3 };
    const attrs: TiptapNode["attrs"] = { _annotation: annotationOf("p", { uuid: "p-0", selector }) };

    expect(isOnlyParagraphContainer([tableWithCell([paragraph("cell", attrs)])])).toBe(true);
  });

  test("is false for a paragraph with references", () => {
    const reference = { properties: { uuid: "entity-0" }, nodeLabels: ["Entity"], status: "unchanged" };
    const attrs: TiptapNode["attrs"] = {
      _annotation: annotationOf("p", {}, [reference] as unknown as DocAnnotation["nodes"]),
    };

    expect(isOnlyParagraphContainer([tableWithCell([paragraph("cell", attrs)])])).toBe(false);
  });

  test("is false for a paragraph with a block classification", () => {
    const attrs: TiptapNode["attrs"] = { _blockClassifications: [annotationOf("closer", { uuid: "closer-0" })] };

    expect(isOnlyParagraphContainer([tableWithCell([paragraph("cell", attrs)])])).toBe(false);
  });

  test("is false for other nodes, e.g. a heading alone in a cell", () => {
    const heading: TiptapNode = { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "head" }] };
    let result: boolean | undefined;

    schema.nodeFromJSON({ type: "doc", content: [tableWithCell([heading])] }).descendants((node, _pos, parent) => {
      if (node.type.name === "heading") {
        result = isContainerParagraph(node, parent, lookups);
      }
    });

    expect(result).toBe(false);
  });
});
