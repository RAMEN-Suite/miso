import { describe, expect, test } from "vitest";
import ValidationError from "../../../src/errors/validation.error.js";
import type { FilterSpec } from "../../../src/models/types.js";
import {
  CURSOR_VERSION,
  decodeCursor,
  encodeCursor,
  type HierarchyCursor,
  type HierarchyQuerySpec,
  querySignature,
} from "../../../src/utils/cursor.js";

/** A listing of a tag's elements, sorted by title, filtered by status and number */
const spec: HierarchyQuerySpec = {
  scope: { kind: "uuids", uuids: ["b", "a", "c"] },
  sort: { kind: "property", field: "title" },
  order: "asc",
  filters: [
    {
      target: { kind: "property", field: "status" },
      operator: "or",
      conditions: [{ comparator: "in", value: ["final", "draft"] }],
    },
    {
      target: { kind: "property", field: "number" },
      operator: "and",
      conditions: [{ comparator: "between", value: [5, 12] }],
    },
  ],
};

/** A cursor at the second Content of the listing */
const cursor: HierarchyCursor = { v: CURSOR_VERSION, g: 1, k: ["Brief", null], u: "uuid-2", s: querySignature(spec) };

/**
 * Encodes any JSON value the way {@linkcode encodeCursor} does, for cursors the server would never produce.
 *
 * @param {unknown} value - The value.
 * @returns {string} The base64url-encoded value.
 */
function encodeRaw(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

describe("encodeCursor / decodeCursor", () => {
  test("a cursor survives the round trip", () => {
    expect(decodeCursor(encodeCursor(cursor), cursor.s)).toEqual(cursor);
  });

  test("the encoded cursor is URL-safe", () => {
    expect(encodeCursor({ ...cursor, k: ["???>>>"] })).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  test.for([
    ["no JSON", Buffer.from("not json").toString("base64url")],
    ["a missing field", encodeRaw({ v: CURSOR_VERSION, g: 1, k: [], s: cursor.s })],
    ["a sort key that is no scalar", encodeRaw({ ...cursor, k: [{}] })],
  ])("rejects a cursor with %s as malformed", ([, raw]) => {
    expect(() => decodeCursor(raw, cursor.s)).toThrow(new ValidationError("Malformed pagination cursor."));
  });

  test("rejects a cursor of another version as outdated, also with fields this version doesn't know", () => {
    const raw: string = encodeRaw({ ...cursor, v: CURSOR_VERSION + 1, extra: true });

    expect(() => decodeCursor(raw, cursor.s)).toThrow(/Outdated/);
  });

  test("rejects a cursor of another sort/filter", () => {
    expect(() => decodeCursor(encodeCursor(cursor), "other")).toThrow(/does not match/);
  });
});

describe("querySignature", () => {
  test("is a 12-digit hex string", () => {
    expect(querySignature(spec)).toMatch(/^[0-9a-f]{12}$/);
  });

  test("ignores the order of the scope's uuids", () => {
    expect(querySignature({ ...spec, scope: { kind: "uuids", uuids: ["c", "a", "b"] } })).toBe(querySignature(spec));
  });

  test("ignores the order of rules, of their conditions and of the values of `in`", () => {
    const [statusRule, numberRule] = spec.filters;
    const reordered: FilterSpec = [numberRule, { ...statusRule, conditions: [{ comparator: "in", value: ["draft", "final"] }] }];

    expect(querySignature({ ...spec, filters: reordered })).toBe(querySignature(spec));
  });

  test.for<[string, Partial<HierarchyQuerySpec>]>([
    ["another scope", { scope: { kind: "uuids", uuids: ["a", "b"] } }],
    ["another sort", { sort: { kind: "distinct" } }],
    ["another order", { order: "desc" }],
    ["no filters", { filters: [] }],
    [
      "swapped bounds of `between`",
      {
        filters: [spec.filters[0], { ...spec.filters[1], conditions: [{ comparator: "between", value: [12, 5] }] }],
      },
    ],
  ])("changes with %s", ([, change]) => {
    expect(querySignature({ ...spec, ...change })).not.toBe(querySignature(spec));
  });
});
