import { describe, expect, test } from "vitest";
import { checkSelector, checkTextRange, isPlainObject } from "../../../src/utils/selector.js";

/**
 * A `TextPositionSelector` from `start` to `end`, both inclusive.
 *
 * @param {number} start - The first char.
 * @param {number} end - The last char.
 * @returns {Record<string, unknown>} The selector.
 */
function textSelector(start: number, end: number): Record<string, unknown> {
  return { type: "TextPositionSelector", start, end };
}

describe("checkSelector", () => {
  test("a valid TextPositionSelector on a text: a range (inclusive) and a zero point", () => {
    expect(checkSelector(textSelector(4, 8), "text")).toEqual([]);
    expect(checkSelector(textSelector(4, 4), "text")).toEqual([]);
  });

  test.for([
    [null, "must be an object"],
    [[], "must be an object"],
    [{ type: "SvgSelector", value: "<svg/>" }, "need a TextPositionSelector"],
    [{ type: "TextPositionSelector", start: -1, end: 4 }, "'start' must be an integer"],
    [{ type: "TextPositionSelector", start: 0, end: 1.5 }, "'end' must be an integer"],
    [{ type: "TextPositionSelector", start: 5, end: 4 }, "must not be greater"],
    [{ type: "TextPositionSelector", start: 0, end: 4, exact: "Abcd" }, "'exact' is not allowed"],
  ])("%j is reported: %s", ([selector, problem]) => {
    expect(checkSelector(selector, "text")).toEqual([expect.stringContaining(problem as string)]);
  });

  test("reports every problem of a selector", () => {
    expect(checkSelector({ type: "TextPositionSelector", start: "0", exact: "A" }, "text")).toHaveLength(3);
  });

  test("media without a selector type only accept known selector types", () => {
    expect(checkSelector(textSelector(0, 1), "image")).toEqual([]);
    expect(checkSelector({ type: "toString" }, "image")).toEqual([expect.stringContaining("Unknown selector type")]);
  });
});

describe("checkTextRange", () => {
  test("a range within the text passes, its end is inclusive", () => {
    expect(checkTextRange(textSelector(0, 4), 5)).toBeUndefined();
  });

  test("a range ending at the text length is beyond the text", () => {
    expect(checkTextRange(textSelector(2, 5), 5)).toBeTypeOf("string");
  });

  test("a zero point right after the last character passes, one further does not", () => {
    expect(checkTextRange(textSelector(5, 5), 5)).toBeUndefined();
    expect(checkTextRange(textSelector(6, 6), 5)).toBeTypeOf("string");
  });

  test("an invalid selector is left to checkSelector", () => {
    expect(checkTextRange(null, 5)).toBeUndefined();
    expect(checkTextRange({ type: "TextPositionSelector", start: -1, end: 9 }, 5)).toBeUndefined();
  });
});

describe("isPlainObject", () => {
  test.for([
    [{}, true],
    [null, false],
    [[], false],
    ["{}", false],
  ])("%j is %s", ([value, expected]) => {
    expect(isPlainObject(value)).toBe(expected);
  });
});
