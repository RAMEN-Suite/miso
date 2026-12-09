import { describe, expect, test } from "vitest";
import { formatPropertyValue } from "../../../../src/utils/helper/helper";

describe("formatPropertyValue", () => {
  test("an object as JSON", () => {
    expect(formatPropertyValue({ a: 1 })).toBe('{"a":1}');
  });

  test("the items of a list one by one, objects as JSON", () => {
    expect(formatPropertyValue([{ a: 1 }, { b: "x" }])).toBe('{"a":1}, {"b":"x"}');
    expect(formatPropertyValue([1, "two", true])).toBe("1, two, true");
  });

  test("no value and an empty list as a dash", () => {
    expect(formatPropertyValue(null)).toBe("—");
    expect(formatPropertyValue([])).toBe("—");
  });
});
