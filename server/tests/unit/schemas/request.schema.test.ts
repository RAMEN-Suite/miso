import { describe, expect, test } from "vitest";
import ValidationError from "../../../src/errors/validation.error.js";
import { commaListSchema, hierarchyQueryBodySchema, parseRequest, uuidListSchema } from "../../../src/schemas/request.schema.js";

describe("hierarchyQueryBodySchema", () => {
  test("fills in no filters, the `distinct` sort, ascending order and the default page size", () => {
    expect(hierarchyQueryBodySchema.parse({ scope: { kind: "top" }, filters: null })).toEqual({
      scope: { kind: "top" },
      filters: [],
      sort: { kind: "distinct" },
      order: "asc",
      limit: 50,
    });
  });

  test.for([
    ["DESC", "desc"],
    ["desc", "desc"],
    ["sideways", "asc"],
  ])("takes the order %s as %s", ([order, expected]) => {
    expect(hierarchyQueryBodySchema.parse({ scope: { kind: "top" }, order }).order).toBe(expected);
  });

  test("requires a scope", () => {
    expect(hierarchyQueryBodySchema.safeParse({}).success).toBe(false);
  });
});

describe("uuidListSchema", () => {
  test("removes duplicates", () => {
    expect(uuidListSchema.parse(["a", "b", "a"])).toEqual(["a", "b"]);
  });

  test.for([
    ["an empty list", []],
    ["an empty uuid", [""]],
    ["more than 1000 uuids", Array.from({ length: 1001 }, (_, index) => `u${index}`)],
  ])("rejects %s", ([, uuids]) => {
    expect(uuidListSchema.safeParse(uuids).success).toBe(false);
  });
});

describe("commaListSchema", () => {
  test("splits a query string and drops empty entries", () => {
    expect(commaListSchema.parse("a,,b, ,c")).toEqual(["a", "b", "c"]);
  });
});

describe("parseRequest", () => {
  test("returns the parsed value", () => {
    expect(parseRequest(uuidListSchema, ["a", "a"])).toEqual(["a"]);
  });

  test("throws a ValidationError that names the problem and its path", () => {
    expect(() => parseRequest(hierarchyQueryBodySchema, { scope: { kind: "children" } })).toThrow(ValidationError);
    expect(() => parseRequest(hierarchyQueryBodySchema, { scope: { kind: "children" } })).toThrow(/scope\.parentUuid/);
  });
});
