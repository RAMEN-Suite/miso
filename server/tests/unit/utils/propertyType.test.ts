import { describe, expect, test } from "vitest";
import { isNumeric } from "../../../src/utils/propertyType.js";
import type { AttributeValueType } from "../../../src/utils/ramen.js";

describe("isNumeric", () => {
  test.for<[AttributeValueType | undefined, boolean]>([
    ["Integer", true],
    ["Float", true],
    ["String", false],
    ["Date", false],
    [undefined, false],
  ])("%s is %s", ([valueType, expected]) => {
    expect(isNumeric(valueType)).toBe(expected);
  });
});
