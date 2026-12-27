import { describe, expect, test } from "vitest";
import { orderDirection } from "../../../src/utils/cypher.js";

describe("orderDirection", () => {
  test.for(["desc", "DESC"])("%s pages with <", (direction) => {
    expect(orderDirection(direction)).toBe("<");
  });

  test.for(["asc", "ASC", "", "Desc"])("%j pages with > (ascending is the default)", (direction) => {
    expect(orderDirection(direction)).toBe(">");
  });
});
