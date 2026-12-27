import { getSchema } from "@tiptap/core";
import { describe, expect, test, vi } from "vitest";
import { PARSE_ISSUE_CODE, StandoffConverter, TiptapNode, createExtensions } from "../../../../../src/editors/text/src";
import { ApiJson } from "../../../../../src/editors/text/src/models/types";
import { createConfigLookups, type TextConfigLookups } from "../../../../../src/editors/text/src/config/lookups";
import { useConfigStore } from "../../../../../src/store/config";
import { testConfig } from "../../../../fixtures/config";
import * as fixtures from "../../../../fixtures/standoff";

// Before the schema: its structural attributes come from the native mappings
useConfigStore().initializeConfig(testConfig);

// Appearance only affects rendering, the node types don't depend on it
const schema = getSchema(createExtensions({ getAppearance: () => undefined }));
const lookups: TextConfigLookups = createConfigLookups(useConfigStore().getModelContext());

function convert(doc: ApiJson) {
  return new StandoffConverter(doc, schema, lookups).getData();
}

/** Concatenates the text of all text nodes below the given node, in document order. */
function docText(node: TiptapNode): string {
  if (node.type === "text") {
    return node.text ?? "";
  }

  return (node.content ?? []).map(docText).join("");
}

/** Returns the top-level blocks of the converted document. */
function blocks(doc: ApiJson): TiptapNode[] {
  return convert(doc).tipTapJson.content ?? [];
}

describe("text invariant", () => {
  test.for(Object.entries(fixtures))("%s: document text equals standoff text", ([, doc]) => {
    const { tipTapJson, issues } = convert(doc);

    expect(docText(tipTapJson)).toBe(doc.text);
    expect(issues.filter((i) => i.code === PARSE_ISSUE_CODE.TEXT_MISMATCH)).toEqual([]);
  });
});

describe("paragraphs", () => {
  test("creates one paragraph per paragraph annotation and keeps its uuid", () => {
    const { tipTapJson, structuralAnnotations } = convert(fixtures.twoParagraphs);

    expect(tipTapJson.content?.map((n) => [n.type, n.attrs?.uuid, docText(n)])).toEqual([
      ["paragraph", "p-0", "Hello"],
      ["paragraph", "p-1", "World"],
    ]);
    expect([...structuralAnnotations.keys()]).toEqual(["p-0", "p-1"]);
  });
});

describe("inline annotations", () => {
  test("keeps overlapping and nested annotations out of the tree with unchanged ranges", () => {
    const { tipTapJson, annotations } = convert(fixtures.inlineOverlap);

    expect(tipTapJson.content).toHaveLength(1);
    expect(tipTapJson.content?.[0].content).toEqual([{ type: "text", text: "abcdefghij" }]);
    expect(
      [...annotations.values()].map((a) => [
        a.node.properties.uuid,
        a.node.properties.selector.start,
        a.node.properties.selector.end,
      ]),
    ).toEqual([
      ["add-1", 1, 5],
      ["del-2", 3, 7],
      ["add-3", 2, 4],
    ]);
  });
});

describe("gaps", () => {
  test("wraps uncovered text in paragraphs and merges whitespace-only gaps into the previous block", () => {
    const content: TiptapNode[] = blocks(fixtures.gaps);

    expect(content.map((n) => [n.attrs?.uuid?.startsWith("p-") ? n.attrs.uuid : "synthetic", docText(n)])).toEqual([
      ["synthetic", "Hi "],
      ["p-0", "Alpha  "],
      ["p-1", "Beta"],
      ["synthetic", " Bye"],
    ]);
  });

  test("extends the range of the block a whitespace gap was merged into", () => {
    const merged: TiptapNode = blocks(fixtures.gaps)[1];

    expect(merged.attrs?._annotation?.node.properties.selector).toMatchObject({ start: 3, end: 9 });
  });

  test("reports whitespace merged into a stored block as an info issue, not as a warning", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { issues } = convert(fixtures.gaps);

    expect(issues.filter((i) => i.code === PARSE_ISSUE_CODE.GAP_CLAMPED)).toEqual([]);
    expect(issues.filter((i) => i.code === PARSE_ISSUE_CODE.WHITESPACE_MERGED)).toEqual([
      expect.objectContaining({ severity: "info", message: expect.stringContaining("1 whitespace passage(s)") }),
    ]);
    expect(info).toHaveBeenCalledWith(expect.any(String), {
      passages: [expect.objectContaining({ start: 8, end: 9, into: expect.stringContaining("p-0") })],
    });

    info.mockRestore();
  });
});

describe("zero points", () => {
  test("places each atom before the character at its index, and after the last character at text length", () => {
    const paragraph = blocks(fixtures.zeroPoints)[0];

    expect(paragraph.content?.map((n) => (n.type === "text" ? n.text : `${n.type}:${n.attrs?.uuid}`))).toEqual([
      "zeroPointAnnotation:metamark-1",
      "abc",
      "zeroPointAnnotation:metamark-2",
      "def",
      "hardBreak:lb-3",
      "ghij",
      "zeroPointAnnotation:metamark-4",
    ]);
  });
});

describe("block classifications", () => {
  test("attaches the classification to the blocks it covers instead of creating a node", () => {
    const { tipTapJson, structuralAnnotations } = convert(fixtures.blockClassification);
    const [first, second] = tipTapJson.content ?? [];

    expect(tipTapJson.content?.map((n) => n.type)).toEqual(["paragraph", "paragraph"]);
    expect(first.attrs?._blockClassifications?.map((a) => a.node.properties.uuid)).toEqual(["opener-2"]);
    expect(second.attrs?._blockClassifications ?? []).toEqual([]);
    expect(structuralAnnotations.has("opener-2")).toBe(true);
  });
});

describe("unicode", () => {
  test("counts indices in UTF-16 code units, like JavaScript string length", () => {
    const { annotations } = convert(fixtures.unicode);
    const selector = annotations.get("add-1")?.node.properties.selector;

    if (!selector) {
      throw new Error("The conversion is missing the annotation add-1");
    }

    const { start, end } = selector;

    expect(fixtures.unicode.text).toHaveLength(9);
    expect(fixtures.unicode.text.slice(start, end + 1)).toBe("b́");
  });
});

describe("annotations without a shape", () => {
  test("reports one error per type with the number of annotations", () => {
    const { issues } = convert(fixtures.unconfigured);

    expect(issues).toEqual([
      {
        severity: "error",
        code: PARSE_ISSUE_CODE.ANNOTATION_SHAPE_UNCONFIGURED,
        message: '2 annotation(s) of the type "unknownType" are not defined in the project\'s guidelines.',
      },
    ]);
  });

  test("an annotation of a modelled type without its shape ref counts as unconfigured", () => {
    const doc: ApiJson = structuredClone(fixtures.twoParagraphs);

    doc.annotations[1].node.shapeRef = null;

    expect(convert(doc).issues.map((issue) => issue.code)).toEqual([PARSE_ISSUE_CODE.ANNOTATION_SHAPE_UNCONFIGURED]);
  });
});
