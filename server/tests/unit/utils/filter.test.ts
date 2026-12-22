import { describe, expect, test } from "vitest";
import UnknownFilterFieldError from "../../../src/errors/unknownFilterField.error.js";
import ValidationError from "../../../src/errors/validation.error.js";
import type { FilterComparator, FilterRule, FilterTarget, ModelAttribute } from "../../../src/models/types.js";
import {
  buildFilterCypher,
  checkTargetField,
  coerceFilterSpec,
  filterableProperties,
  labelsOfClassifiers,
  targetExpression,
} from "../../../src/utils/filter.js";
import { testContext, testLetterRef, testVolumeRef } from "../../fixtures/modelContext.js";

/** The allowlist of the test model */
const properties: Map<string, ModelAttribute> = filterableProperties(testContext);

/**
 * Builds the Cypher of a single rule with a single condition.
 *
 * @param {string} field - The property.
 * @param {FilterComparator} comparator - The comparator.
 * @param {unknown} value - The value.
 * @returns {string} The WHERE body.
 */
function clauseOf(field: string, comparator: FilterComparator, value: unknown): string {
  return buildFilterCypher(testContext, [rule(property(field), [[comparator, value]])], properties).clause;
}

/**
 * Coerces a single rule with a single condition.
 *
 * @param {string} field - The property.
 * @param {FilterComparator} comparator - The comparator.
 * @param {unknown} value - The raw value.
 * @returns {unknown} The coerced value, `undefined` if the condition was dropped.
 */
function coercedValue(field: string, comparator: FilterComparator, value: unknown): unknown {
  return coerceFilterSpec(testContext, [rule(property(field), [[comparator, value]])], properties)[0]?.conditions[0].value;
}

/**
 * A target on a node property.
 *
 * @param {string} field - The property.
 * @returns {FilterTarget} The target.
 */
function property(field: string): FilterTarget {
  return { kind: "property", field };
}

/**
 * A rule with the given conditions.
 *
 * @param {FilterTarget} target - The target.
 * @param {[FilterComparator, unknown][]} conditions - Comparator and value of each condition.
 * @param {"and" | "or"} operator - How the conditions are joined.
 * @returns {FilterRule} The rule.
 */
function rule(target: FilterTarget, conditions: [FilterComparator, unknown][], operator: "and" | "or" = "and"): FilterRule {
  return { target, operator, conditions: conditions.map(([comparator, value]) => ({ comparator, value })) };
}

describe("filterableProperties", () => {
  test("holds the attributes of the Collection base node and of its refinements", () => {
    expect([...properties.keys()]).toEqual(
      expect.arrayContaining(["label", "title", "number", "sent", "published", "keywords", "status"]),
    );
  });
});

describe("checkTargetField", () => {
  test("accepts a property of the model and the targets without a field", () => {
    expect(() => checkTargetField(property("title"), properties)).not.toThrow();
    expect(() => checkTargetField({ kind: "distinct" }, properties)).not.toThrow();
    expect(() => checkTargetField({ kind: "classifier" }, properties)).not.toThrow();
  });

  test("rejects a property the model doesn't define, naming it", () => {
    expect(() => checkTargetField(property("n.uuid} DETACH DELETE n //"), properties)).toThrow(UnknownFilterFieldError);
    expect(() => checkTargetField(property("missing"), properties)).toThrow(expect.objectContaining({ field: "missing" }));
  });
});

describe("coerceFilterSpec", () => {
  test("drops conditions without input, and rules left without conditions", () => {
    const spec = coerceFilterSpec(
      testContext,
      [
        rule(property("title"), [
          ["contains", ""],
          ["equals", null],
          ["startsWith", undefined],
        ]),
      ],
      properties,
    );

    expect(spec).toEqual([]);
  });

  test("keeps `in` with an empty list, which matches nothing", () => {
    expect(coercedValue("status", "in", [])).toEqual([]);
  });

  test("sets the value of the valueless comparators to null", () => {
    expect(coercedValue("title", "isEmpty", "ignored")).toBeNull();
  });

  test.for<[string, FilterComparator, unknown, unknown]>([
    ["number", "equals", "12", 12],
    ["number", "equals", 3.5, 3.5],
    ["sent", "dateIs", "2024-03-05T22:00:00Z", "2024-03-05"],
    ["published", "equals", true, true],
    ["title", "equals", "Brief", "Brief"],
  ])("coerces %s %s %j to %j", ([field, comparator, value, expected]) => {
    expect(coercedValue(field, comparator, value)).toEqual(expected);
  });

  test("coerces each value of a list comparator", () => {
    expect(coercedValue("number", "between", ["5", 12])).toEqual([5, 12]);
  });

  test.for<[string, FilterComparator, unknown, string]>([
    ["title", "equals", 5, "Expected a string value"],
    ["published", "equals", "true", "Expected a boolean value"],
    ["number", "equals", "twelve", "Expected a numeric value"],
    ["sent", "dateIs", "yesterday", "Expected a date value"],
  ])("rejects %s %s %j: %s", ([field, comparator, value, message]) => {
    expect(() => coercedValue(field, comparator, value)).toThrow(message);
  });

  test.for<[string, FilterComparator]>([
    ["title", "gt"],
    ["number", "contains"],
    ["published", "lt"],
    ["sent", "equals"],
    ["keywords", "equals"],
  ])("rejects a comparator that doesn't fit the value type: %s %s", ([field, comparator]) => {
    expect(() => coercedValue(field, comparator, "x")).toThrow(ValidationError);
  });

  test("allows only membership comparators and declared values on a property with options", () => {
    expect(coercedValue("status", "in", ["draft", "final"])).toEqual(["draft", "final"]);
    expect(() => coercedValue("status", "contains", "dra")).toThrow(/cannot be used/);
    expect(() => coercedValue("status", "equals", "archived")).toThrow(/not one of the allowed values/);
  });

  test("rejects a rule on a property the model doesn't define", () => {
    expect(() => coercedValue("missing", "equals", "x")).toThrow(UnknownFilterFieldError);
  });

  test("drops node types the model doesn't know from a classifier rule", () => {
    const spec = coerceFilterSpec(
      testContext,
      [rule({ kind: "classifier" }, [["in", [testLetterRef, "unknown:ref"]]])],
      properties,
    );

    expect(spec[0].conditions).toEqual([{ comparator: "in", value: [testLetterRef] }]);
  });
});

describe("labelsOfClassifiers", () => {
  test("a type matches its own label and the labels of its refinements", () => {
    expect(labelsOfClassifiers(testContext, [testLetterRef]).sort()).toEqual(["Letter", "Volume"]);
    expect(labelsOfClassifiers(testContext, [testVolumeRef])).toEqual(["Volume"]);
  });

  test("no types match no labels", () => {
    expect(labelsOfClassifiers(testContext, [])).toEqual([]);
  });
});

describe("targetExpression", () => {
  test("quotes a property name", () => {
    expect(targetExpression(property("title"))).toBe("n.`title`");
  });

  test("falls back from the label to a text preview for `distinct`", () => {
    expect(targetExpression({ kind: "distinct" })).toBe("coalesce(n.label, left(n.text, $previewLength), '')");
  });

  test("rejects the node type, which has no scalar value", () => {
    expect(() => targetExpression({ kind: "classifier" })).toThrow(ValidationError);
  });
});

describe("buildFilterCypher", () => {
  test("is `true` without rules", () => {
    expect(buildFilterCypher(testContext, [], properties)).toEqual({ clause: "true", params: {} });
  });

  test("joins the conditions of a rule by its operator and the rules by AND, values as parameters", () => {
    const result = buildFilterCypher(
      testContext,
      [
        rule(
          property("title"),
          [
            ["contains", "brief"],
            ["startsWith", "an"],
          ],
          "or",
        ),
        rule(property("number"), [["gte", 5]]),
      ],
      properties,
    );

    expect(result.clause).toBe(
      "((toLower(n.`title`) CONTAINS toLower($f0)) OR (toLower(n.`title`) STARTS WITH toLower($f1)))\n" +
        "      AND ((n.`number` >= $f2))",
    );
    expect(result.params).toEqual({ f0: "brief", f1: "an", f2: 5 });
  });

  test.for<[string, FilterComparator, unknown, string]>([
    ["number", "between", [5, 12], "((n.`number` >= $f0[0] AND n.`number` <= $f0[1]))"],
    ["status", "in", ["draft"], "((n.`status` IN $f0))"],
    ["keywords", "in", ["love"], "((any(item IN n.`keywords` WHERE item IN $f0)))"],
    ["sent", "dateBefore", "2024-01-01", "((n.`sent` < $f0))"],
    ["title", "notEquals", "x", "((n.`title` <> $f0))"],
  ])("renders %s %s", ([field, comparator, value, expected]) => {
    expect(clauseOf(field, comparator, value)).toBe(expected);
  });

  test.for<[string, FilterComparator, string]>([
    ["title", "isEmpty", "((n.`title` IS NULL OR (n.`title` = '')))"],
    ["keywords", "isNotEmpty", "((n.`keywords` IS NOT NULL AND NOT (size(n.`keywords`) = 0)))"],
    ["number", "isEmpty", "((n.`number` IS NULL))"],
  ])("counts a blank value as empty where the type has one: %s %s", ([field, comparator, expected]) => {
    expect(clauseOf(field, comparator, null)).toBe(expected);
  });

  test("matches node types by the labels of their nodes", () => {
    const result = buildFilterCypher(testContext, [rule({ kind: "classifier" }, [["in", [testVolumeRef]]])], properties);

    expect(result.clause).toBe("((size(apoc.coll.intersection($f0, labels(n))) > 0))");
    expect(result.params).toEqual({ f0: ["Volume"] });
  });
});
