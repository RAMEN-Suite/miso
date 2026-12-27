import { describe, expect, test } from "vitest";
import NotFoundError from "../../../src/errors/notFound.error.js";
import { getToolUrl } from "../../../src/utils/helper.js";

describe("getToolUrl", () => {
  test("returns the configured URL of a known tool", () => {
    expect(getToolUrl("tori")).toBe("http://tori.test");
  });

  test("throws for a known tool without a configured URL", () => {
    expect(() => getToolUrl("shoyu")).toThrow(NotFoundError);
  });

  test("throws for an unknown tool", () => {
    expect(() => getToolUrl("NEO4J_PW")).toThrow(NotFoundError);
  });

  test("throws for inherited object keys", () => {
    expect(() => getToolUrl("toString")).toThrow(NotFoundError);
  });
});
