import { describe, expect, test } from "vitest";
import { stampUuid } from "../../../../../src/editors/text/src/utils/helper/annotationHelper";
import { Annotation, EditRelation } from "../../../../../src/models/types";

function reference(from: string, to: string, status: EditRelation["status"]): EditRelation {
  return { from, to, status, type: "REFERS_TO", relationRef: "refersTo" };
}

function annotation(uuid: string | undefined, relations: EditRelation[]): Annotation {
  return {
    node: { properties: { uuid, type: "p" }, nodeLabels: ["Annotation"] },
    status: "unchanged",
    nodes: [],
    relations,
  } as unknown as Annotation;
}

describe("stampUuid", () => {
  test("moves the relations of the old uuid to the new one as added", () => {
    const stamped: Annotation = annotation("old", [
      reference("old", "entity", "unchanged"),
      reference("old", "removedEntity", "removed"),
      reference("sub", "entity", "unchanged"),
    ]);

    stampUuid(stamped, "new");

    expect(stamped.node.properties.uuid).toBe("new");
    expect(stamped.relations).toEqual([reference("new", "entity", "added"), reference("sub", "entity", "unchanged")]);
  });

  test("keeps the relations if the uuid is the same", () => {
    const stamped: Annotation = annotation("same", [reference("same", "entity", "unchanged")]);

    stampUuid(stamped, "same");

    expect(stamped.relations).toEqual([reference("same", "entity", "unchanged")]);
  });

  test("sets the uuid of an annotation without one", () => {
    const stamped: Annotation = annotation(undefined, []);

    stampUuid(stamped, "new");

    expect(stamped.node.properties.uuid).toBe("new");
  });
});
