import { int } from "neo4j-driver";
import { describe, expect, test } from "vitest";
import ValidationError from "../../../src/errors/validation.error.js";
import type { WritePayload } from "../../../src/schemas/requestFormats.schema.js";
import { toNodeChanges } from "../../../src/utils/nodeUpdate.js";
import type { SystemStamp } from "../../../src/utils/systemAttributes.js";
import { testContext as context, testRefs as refs } from "../../fixtures/modelContext.js";

type PayloadNode = WritePayload["nodes"][number];
type PayloadRelation = WritePayload["relations"][number];

/** The stamp of every write in these tests */
const stamp: SystemStamp = { now: "2026-12-22T10:00:00.000Z", user: undefined };

/**
 * The changes of a payload with the given nodes and relations.
 *
 * @param {PayloadNode[]} nodes - The nodes.
 * @param {PayloadRelation[]} relations - The relations.
 * @returns {ReturnType<typeof toNodeChanges>} The changes.
 */
function changesOf(nodes: PayloadNode[], relations: PayloadRelation[] = []): ReturnType<typeof toNodeChanges> {
  return toNodeChanges(context, { nodes, relations }, stamp);
}

/**
 * A payload Letter with the given status and properties.
 *
 * @param {PayloadNode["status"]} status - The status.
 * @param {Record<string, unknown>} properties - The properties besides the uuid.
 * @returns {PayloadNode} The node, with a fingerprint unless created.
 */
function letter(status: PayloadNode["status"], properties: Record<string, unknown> = {}): PayloadNode {
  return {
    status,
    classifierRef: refs.letter,
    properties: { uuid: "letter-1", ...properties },
    ...(status === "created" ? {} : { fingerprint: "fp-1" }),
  };
}

describe("toNodeChanges: nodes", () => {
  test("a created node gets the labels of its lineage, Neo4j values and stamped system attributes", () => {
    const { create } = changesOf([letter("created", { title: "Brief", number: 3, modifiedAt: "client" })]);

    expect(create).toEqual([
      {
        nodeLabels: ["Collection", "Letter"],
        properties: { uuid: "letter-1", title: "Brief", number: int(3), createdAt: stamp.now, modifiedAt: stamp.now },
      },
    ]);
  });

  test("a modified node keeps its stored CREATED_* attributes and passes its fingerprint", () => {
    const { update, fingerprints } = changesOf([letter("modified", { title: "Brief", createdAt: "client" })]);

    expect(update).toEqual([
      {
        nodeLabels: ["Collection", "Letter"],
        properties: { uuid: "letter-1", title: "Brief", modifiedAt: stamp.now },
        keep: ["createdAt"],
      },
    ]);
    expect(fingerprints).toEqual(new Map([["letter-1", "fp-1"]]));
  });

  test("a deleted node is deleted by its uuid only", () => {
    const { delete: deleted } = changesOf([letter("deleted", { title: "Brief" })]);

    expect(deleted).toEqual([{ nodeLabels: [], properties: { uuid: "letter-1" } }]);
  });

  test("an annotation gets its type from its shape and its selector as JSON string", () => {
    const selector = { type: "TextPositionSelector", start: 0, end: 4 };
    const { create } = changesOf([
      {
        status: "created",
        classifierRef: refs.textFamily,
        shapeRef: refs.persName,
        properties: { uuid: "annotation-1", key: "pers01", selector },
      },
    ]);

    expect(create[0].nodeLabels).toEqual(["Annotation", "TextAnnotation"]);
    expect(create[0].properties).toEqual({
      uuid: "annotation-1",
      key: "pers01",
      selector: JSON.stringify(selector),
      type: "persName",
      editedAt: stamp.now,
    });
  });

  test.for<[string, PayloadNode, string]>([
    ["a modified node without fingerprint", { ...letter("modified"), fingerprint: undefined }, "has no fingerprint"],
    ["an unknown node type", { ...letter("created"), classifierRef: "unknown:ref" }, "unknown node type"],
    ["a missing node type", { ...letter("created"), classifierRef: null }, "unknown node type"],
    ["an unknown annotation type", { ...letter("created"), shapeRef: "unknown:ref" }, "unknown annotation type"],
    ["a number that isn't whole", letter("created", { number: 2.5 }), "must be a whole number"],
  ])("rejects %s", ([, node, message]) => {
    expect(() => changesOf([node])).toThrow(new RegExp(message));
  });
});

describe("toNodeChanges: relations", () => {
  test("added and removed relations get the name of their relation definition as type", () => {
    const relation = { relationRef: refs.onText, type: "ignored", from: "text-1", to: "annotation-1" };
    const { attach, remove } = changesOf(
      [],
      [
        { ...relation, status: "added" },
        { ...relation, status: "removed" },
      ],
    );
    const edge = { type: "HAS_ANNOTATION", startUuid: "text-1", endUuid: "annotation-1" };

    expect(attach).toEqual([edge]);
    expect(remove).toEqual([edge]);
  });

  test("a removed relation without definition is removed by its stored RAMEN type", () => {
    const { remove } = changesOf([], [{ status: "removed", relationRef: null, type: "PART_OF", from: "a", to: "b" }]);

    expect(remove).toEqual([{ type: "PART_OF", startUuid: "a", endUuid: "b" }]);
  });

  test.for<[string, PayloadRelation]>([
    ["an added relation without definition", { status: "added", relationRef: null, type: "PART_OF", from: "a", to: "b" }],
    ["an unknown definition", { status: "added", relationRef: "unknown:ref", type: "PART_OF", from: "a", to: "b" }],
    ["a local ref", { status: "added", relationRef: "local", type: "PART_OF", from: "a", to: "b" }],
    ["a removed relation of no RAMEN type", { status: "removed", relationRef: null, type: "KNOWS", from: "a", to: "b" }],
  ])("rejects %s", ([, relation]) => {
    expect(() => changesOf([], [relation])).toThrow(ValidationError);
  });
});
