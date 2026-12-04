import { Decoration } from "@tiptap/pm/view";
import { Mapping, StepMap } from "@tiptap/pm/transform";
import { describe, expect, test } from "vitest";
import { isClippedBy } from "../../../../../src/editors/text/src/extensions/annotationDecoration";

/** The decoration covers the positions 5 to 10. */
const deco: Decoration = Decoration.inline(5, 10, {});

/** A change that replaces `size` positions from `start` with `newSize` new ones. */
function change(start: number, size: number, newSize: number = 0): Mapping {
  return new Mapping([new StepMap([start, size, newSize])]);
}

describe("isClippedBy", () => {
  test("is true for a deletion over the end", () => {
    expect(isClippedBy(deco, change(8, 4))).toBe(true);
  });

  test("is true for a deletion over the start", () => {
    expect(isClippedBy(deco, change(3, 4))).toBe(true);
  });

  test("is true for a deletion of the whole range", () => {
    expect(isClippedBy(deco, change(4, 8))).toBe(true);
  });

  test("is false for a deletion before the range", () => {
    expect(isClippedBy(deco, change(1, 2))).toBe(false);
  });

  test("is false for a deletion inside the range", () => {
    expect(isClippedBy(deco, change(6, 2))).toBe(false);
  });

  test("is false for an insertion at the end", () => {
    expect(isClippedBy(deco, change(10, 0, 3))).toBe(false);
  });
});
