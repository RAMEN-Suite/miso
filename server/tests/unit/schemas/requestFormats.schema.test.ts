import { describe, expect, test } from "vitest";
import {
  filterRuleSchema,
  hierarchyScopeSchema,
  isEmptyFilterValue,
  paginationLimitSchema,
  searchQuerySchema,
  sortTargetSchema,
  writePayloadSchema,
} from "../../../src/schemas/requestFormats.schema.js";

describe("paginationLimitSchema", () => {
  test.for([
    ["20", 20],
    [20, 20],
    [5000, 1000],
    [undefined, 50],
    ["abc", 50],
    [0, 50],
    [-3, 50],
    [2.5, 50],
  ])("%j becomes %j", ([value, expected]) => {
    expect(paginationLimitSchema.parse(value)).toBe(expected);
  });
});

describe("hierarchyScopeSchema", () => {
  test.for([
    { kind: "children", parentUuid: "p" },
    { kind: "descendants", ancestorUuid: "a" },
    { kind: "top" },
    { kind: "all" },
    { kind: "uuids", uuids: [] },
  ])("accepts %j", (scope) => {
    expect(hierarchyScopeSchema.parse(scope)).toEqual(scope);
  });

  test.for([{ kind: "children" }, { kind: "children", parentUuid: "" }, { kind: "parent" }, null])("rejects %j", (scope) => {
    expect(hierarchyScopeSchema.safeParse(scope).success).toBe(false);
  });
});

describe("sortTargetSchema", () => {
  test("rejects the node type, which has no ordering", () => {
    expect(sortTargetSchema.safeParse({ kind: "classifier" }).success).toBe(false);
  });
});

describe("filterRuleSchema", () => {
  /**
   * A rule on the `title` property with one condition.
   *
   * @param {string} comparator - The comparator.
   * @param {unknown} value - The value.
   * @returns {unknown} The raw rule.
   */
  function titleRule(comparator: string, value: unknown): unknown {
    return { target: { kind: "property", field: "title" }, operator: "and", conditions: [{ comparator, value }] };
  }

  test.for([
    ["or", "or"],
    ["OR", "or"],
    ["AND", "and"],
  ])("normalizes the operator %s to %s", ([operator, expected]) => {
    const rule = { target: { kind: "distinct" }, operator, conditions: [] };

    expect(filterRuleSchema.parse(rule).operator).toBe(expected);
  });

  test("the list comparators need an array, `between` exactly two values", () => {
    expect(filterRuleSchema.safeParse(titleRule("in", "a")).error?.issues[0].message).toBe(
      'Comparator "in" needs an array value.',
    );
    expect(filterRuleSchema.safeParse(titleRule("between", [1])).error?.issues[0].message).toContain("exactly two values");
    expect(filterRuleSchema.safeParse(titleRule("between", [1, 2])).success).toBe(true);
  });

  test("conditions without input pass, the server drops them", () => {
    expect(filterRuleSchema.safeParse(titleRule("in", null)).success).toBe(true);
    expect(filterRuleSchema.safeParse(titleRule("between", "")).success).toBe(true);
  });

  test("rejects an unknown comparator", () => {
    expect(filterRuleSchema.safeParse(titleRule("like", "a")).success).toBe(false);
  });

  test.for([
    [{ comparator: "in", value: ["a:b"] }, true],
    [{ comparator: "in", value: [] }, true],
    [{ comparator: "equals", value: "a:b" }, false],
    [{ comparator: "in", value: [1] }, false],
    [{ comparator: "in", value: null }, false],
  ])("a classifier rule with %j is valid: %s", ([condition, valid]) => {
    const rule = { target: { kind: "classifier" }, operator: "and", conditions: [condition] };

    expect(filterRuleSchema.safeParse(rule).success).toBe(valid);
  });
});

describe("searchQuerySchema", () => {
  test("requires a classifier ref and fills in the rest", () => {
    expect(searchQuerySchema.parse({ classifierRef: "m:letter" })).toEqual({
      classifierRef: "m:letter",
      search: "",
      order: "asc",
      limit: 50,
      offset: 0,
    });
    expect(searchQuerySchema.safeParse({}).error?.message).toContain("`classifierRef`");
  });

  test("replaces invalid optional values with their defaults", () => {
    const query = searchQuerySchema.parse({ classifierRef: "m:letter", order: "DESC", offset: "-1", limit: "10" });

    expect(query).toMatchObject({ order: "asc", offset: 0, limit: 10 });
  });
});

describe("writePayloadSchema", () => {
  const node = { status: "created", classifierRef: "m:letter", properties: { uuid: "u1", title: "Brief" } };
  const relation = { status: "added", relationRef: "m:rel", type: "PART_OF", from: "u1", to: "u2" };

  test("keeps the properties and unknown keys of nodes and relations", () => {
    const payload = { nodes: [{ ...node, extra: true }], relations: [relation] };

    expect(writePayloadSchema.parse(payload)).toEqual(payload);
  });

  test.for([
    ["a node without uuid", { nodes: [{ ...node, properties: {} }], relations: [] }],
    ["an unchanged node", { nodes: [{ ...node, status: "unchanged" }], relations: [] }],
    ["a relation without end", { nodes: [], relations: [{ ...relation, to: "" }] }],
    ["a missing relations list", { nodes: [] }],
  ])("rejects %s", ([, payload]) => {
    expect(writePayloadSchema.safeParse(payload).success).toBe(false);
  });
});

describe("isEmptyFilterValue", () => {
  test.for([
    [null, true],
    [undefined, true],
    ["", true],
    [[], false],
    [0, false],
    [false, false],
  ])("%j is %s", ([value, expected]) => {
    expect(isEmptyFilterValue(value)).toBe(expected);
  });
});
