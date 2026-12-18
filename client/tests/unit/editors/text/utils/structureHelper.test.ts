import { Node, Schema } from "@tiptap/pm/model";
import { describe, expect, test, vi } from "vitest";

vi.mock("../../../../../src/editors/text/src/external", () => ({
  useConfigStore: () => ({ getShapeOfNative: () => undefined }),
}));

const { getBlockKeysBetween } = await import("../../../../../src/editors/text/src/utils/helper/structureHelper");

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { content: "inline*", group: "block", attrs: { uuid: { default: null } } },
    table: { content: "row+", group: "block", attrs: { uuid: { default: null } } },
    row: { content: "cell+", attrs: { uuid: { default: null } } },
    cell: { content: "paragraph+", attrs: { uuid: { default: null } } },
    text: { group: "inline" },
  },
});

/**
 * Doc positions:
 * 0 <p p1> 1 a 2 b 3 </p> 4 <table t> 5 <row r> 6 <cell c> 7 <p p2> 8 c 9 </p> 10 </cell> 11 </row> 12 </table> 13
 * 13 <p (no uuid)> 14 d 15 </p> 16
 */
const doc: Node = schema.node("doc", null, [
  schema.node("paragraph", { uuid: "p1" }, [schema.text("ab")]),
  schema.node("table", { uuid: "t" }, [
    schema.node("row", { uuid: "r" }, [
      schema.node("cell", { uuid: "c" }, [schema.node("paragraph", { uuid: "p2" }, [schema.text("c")])]),
    ]),
  ]),
  schema.node("paragraph", null, [schema.text("d")]),
]);

function keysBetween(from: number, to: number = from): string[] {
  return [...getBlockKeysBetween(doc.resolve(from), doc.resolve(to))];
}

describe("getBlockKeysBetween", () => {
  test("returns the paragraph of a cursor in its text", () => {
    expect(keysBetween(2)).toEqual(["p1"]);
  });

  test("returns the blocks around a cursor in a table cell", () => {
    expect(keysBetween(8)).toEqual(["t", "r", "c", "p2"]);
  });

  test("counts the block right after a cursor between blocks", () => {
    expect(keysBetween(0)).toEqual(["p1"]);
    expect(keysBetween(4)).toEqual(["t"]);
    expect(keysBetween(6)).toEqual(["t", "r", "c"]);
  });

  test("uses the position before the block as key of a block without uuid", () => {
    expect(keysBetween(14)).toEqual(["13"]);
    expect(keysBetween(13)).toEqual(["13"]);
  });

  test("returns every block a range touches", () => {
    expect(new Set(keysBetween(2, 14))).toEqual(new Set(["p1", "t", "r", "c", "p2", "13"]));
    expect(new Set(keysBetween(2, 8))).toEqual(new Set(["p1", "t", "r", "c", "p2"]));
  });

  test("leaves out the block a range ends right before", () => {
    expect(keysBetween(1, 4)).toEqual(["p1"]);
  });
});
