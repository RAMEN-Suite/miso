import { Node, Schema } from "@tiptap/pm/model";
import { describe, expect, test } from "vitest";
import {
  indexToPosition,
  positionsToIndices,
  trimRangeToText,
} from "../../../../../src/editors/text/src/utils/helper/positionHelper";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "inline*", group: "block" },
    text: { group: "inline" },
    lb: { inline: true, group: "inline", atom: true },
  },
});

/**
 * Two paragraphs "abc¬" and "de¬f" (¬ = line break atom). Doc positions:
 * 0 <p> 1 a 2 b 3 c 4 ¬ 5 </p> 6 <p> 7 d 8 e 9 ¬ 10 f 11 </p> 12
 */
const doc: Node = schema.node("doc", null, [
  schema.node("paragraph", null, [schema.text("abc"), schema.node("lb")]),
  schema.node("paragraph", null, [schema.text("de"), schema.node("lb"), schema.text("f")]),
]);

function indexOf(pos: number): number | undefined {
  return positionsToIndices(doc, [pos]).get(pos);
}

describe("positionsToIndices", () => {
  test("maps positions inside text to the chars before them", () => {
    expect(indexOf(1)).toBe(0);
    expect(indexOf(3)).toBe(2);
    expect(indexOf(8)).toBe(4);
  });

  test("maps a position after an atom at the end of a paragraph to the next char", () => {
    expect(indexOf(5)).toBe(3);
  });

  test("maps positions between paragraphs to the next char", () => {
    expect(indexOf(6)).toBe(3);
    expect(indexOf(7)).toBe(3);
  });

  test("maps a position after an atom inside a paragraph to the next char", () => {
    expect(indexOf(10)).toBe(5);
  });

  test("maps positions after the last text node to the text length", () => {
    const atomOnlyEnd: Node = schema.node("doc", null, [schema.node("paragraph", null, [schema.text("ab"), schema.node("lb")])]);

    expect(positionsToIndices(atomOnlyEnd, [4, 5]).get(4)).toBe(2);
    expect(positionsToIndices(atomOnlyEnd, [4, 5]).get(5)).toBe(2);
  });

  test("maps every position given, in any order", () => {
    const indices: Map<number, number> = positionsToIndices(doc, [12, 0, 4, 4]);

    expect([...indices.entries()].sort((a, b) => a[0] - b[0])).toEqual([
      [0, 0],
      [4, 3],
      [12, 6],
    ]);
  });

  test("returns every char index converted by indexToPosition", () => {
    for (let index = 0; index <= doc.textContent.length; index++) {
      expect(indexOf(indexToPosition(doc, index))).toBe(index);
    }
  });
});

describe("trimRangeToText", () => {
  test("removes a trailing atom", () => {
    expect(trimRangeToText(doc, 1, 5)).toEqual({ from: 1, to: 4 });
  });

  test("removes a paragraph boundary and an atom at the end", () => {
    expect(trimRangeToText(doc, 2, 7)).toEqual({ from: 2, to: 4 });
  });

  test("removes a leading paragraph boundary", () => {
    expect(trimRangeToText(doc, 4, 9)).toEqual({ from: 7, to: 9 });
  });

  test("keeps atoms in the middle", () => {
    expect(trimRangeToText(doc, 7, 11)).toEqual({ from: 7, to: 11 });
  });

  test("returns null for a range without text", () => {
    expect(trimRangeToText(doc, 4, 5)).toBeNull();
    expect(trimRangeToText(doc, 9, 10)).toBeNull();
  });
});
