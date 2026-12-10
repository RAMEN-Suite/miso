import { describe, expect, test } from "vitest";
import { DataTypes, RAMEN_ELEMENT, RamenModel, Relation } from "@ramen-suite/core";
import { checkConfig, type ConfigFinding } from "../../../src/schemas/misoConfig.schema";
import { addNativeShapes } from "../../fixtures/nativeMappings";

/**
 * A Letter with `created` and `changed` (DateTime), `editor` (String), `revisions` (a list of DateTime) and `count`
 * (Integer), a PrivateLetter refining it with its own `stamped` (DateTime), and the annotation shape `persName` with
 * `seen` (DateTime) and `noted` (DateTime).
 */
function buildModel() {
  const edition = RamenModel.create("System attributes test");
  const letter = edition.createNode({ name: "Letter", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const privateLetter = edition.createNode({ name: "PrivateLetter", refines: letter.id }).element;
  const text = edition.createNode({ name: "Text", refines: RAMEN_ELEMENT.CONTENT }).element;
  const family = edition.createNode({ name: "TextAnnotation", refines: RAMEN_ELEMENT.ANNOTATION }).element;
  const dateTime = edition.createDataType({
    name: "IsoDateTime",
    baseType: DataTypes.String,
    constraints: [{ id: "IsoDateTimeFormat", name: "format", language: "format", expression: "date-time" }],
  }).element;
  const single = { lowerBound: 0, upperBound: 1 };
  const attribute = (owner: typeof letter, name: string, typeId: string, bounds = single) =>
    edition.createAttribute(owner, { name, typeId, bounds }).element;
  const created = attribute(letter, "created", dateTime.id);
  const changed = attribute(letter, "changed", dateTime.id);
  const editor = attribute(letter, "editor", DataTypes.String);
  const revisions = attribute(letter, "revisions", dateTime.id, { lowerBound: 0, upperBound: -1 });
  const count = attribute(letter, "count", DataTypes.Integer);
  const stamped = attribute(privateLetter, "stamped", dateTime.id);
  const onText: Relation = edition.hasAnnotation(text, family).element;
  const persName = edition.createAnnotationShape({
    node: family,
    type: "persName",
    properties: [
      { name: "seen", typeId: dateTime.id, bounds: single },
      { name: "noted", typeId: dateTime.id, bounds: single },
    ],
    relations: [{ relations: [onText], direction: "incoming", bounds: { lowerBound: 1, upperBound: 1 } }],
  }).element;
  const { mappings, classifiers } = addNativeShapes(edition, text);
  const modelId: string = edition.getModel().id;
  const ref = (element: { id: string }): string => `${modelId}:${element.id}`;
  const refs = {
    letter: ref(letter),
    privateLetter: ref(privateLetter),
    persName: ref(persName),
    created: ref(created),
    changed: ref(changed),
    editor: ref(editor),
    revisions: ref(revisions),
    count: ref(count),
    stamped: ref(stamped),
    seen: ref(persName.properties[0]),
    noted: ref(persName.properties[1]),
  };

  /**
   * The findings about system attributes for the given mappings.
   *
   * @param letter - System attributes of Letter's attributes, by attribute ref.
   * @param options - Further mappings.
   * @param options.privateLetter - Of PrivateLetter's attributes.
   * @param options.persName - Of persName's properties.
   */
  function systemFindings(
    letter: Record<string, string>,
    options: { privateLetter?: Record<string, string>; persName?: Record<string, string> } = {},
  ): ConfigFinding[] {
    const entries = (mapped: Record<string, string> = {}) =>
      Object.fromEntries(Object.entries(mapped).map(([attributeRef, system]) => [attributeRef, { name: "", system }]));
    const { findings } = checkConfig({
      $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
      id: "systemAttributesTest",
      model: edition.export(),
      elements: {
        classifiers: {
          ...classifiers,
          [refs.letter]: { name: "Letter", attributes: entries(letter) },
          [refs.privateLetter]: { name: "PrivateLetter", attributes: entries(options.privateLetter) },
        },
        annotations: { [refs.persName]: { name: "persName", attributes: entries(options.persName) } },
      },
      editors: { text: { mappings } },
    });

    return findings.filter((finding) => finding.path.endsWith(".system"));
  }

  return { refs, systemFindings };
}

describe("system attributes", () => {
  const { refs, systemFindings } = buildModel();

  test("single attributes of the right type are fine", () => {
    expect(
      systemFindings(
        { [refs.created]: "CREATED_AT", [refs.changed]: "MODIFIED_AT", [refs.editor]: "CREATED_BY" },
        { persName: { [refs.seen]: "MODIFIED_AT" } },
      ),
    ).toEqual([]);
  });

  test("an unknown system attribute is a format problem", () => {
    const { findings } = checkConfig({
      $schema: "x",
      id: "x",
      model: {},
      elements: { classifiers: { a: { name: "a", attributes: { b: { name: "b", system: "UPDATED_AT" } } } } },
    });

    expect(findings).toEqual([expect.objectContaining({ severity: "problem", message: expect.stringContaining("system") })]);
  });

  test("an attribute of the wrong type is a problem", () => {
    expect(systemFindings({ [refs.count]: "CREATED_AT", [refs.created]: "CREATED_BY" })).toEqual([
      expect.objectContaining({ severity: "problem", attributeRef: refs.created, message: expect.stringContaining("String") }),
      expect.objectContaining({ severity: "problem", attributeRef: refs.count, message: expect.stringContaining("DateTime") }),
    ]);
  });

  test("a list is a problem", () => {
    expect(systemFindings({ [refs.revisions]: "MODIFIED_AT" })).toEqual([
      expect.objectContaining({
        severity: "problem",
        attributeRef: refs.revisions,
        message: expect.stringContaining("a list of"),
      }),
    ]);
  });

  test("a system attribute mapped twice on a shape is a problem", () => {
    expect(systemFindings({}, { persName: { [refs.seen]: "MODIFIED_AT", [refs.noted]: "MODIFIED_AT" } })).toEqual([
      expect.objectContaining({ severity: "problem", ref: refs.persName, attributeRef: refs.noted }),
    ]);
  });

  test("an inherited duplicate is reported once, on the subtype's attribute", () => {
    expect(systemFindings({ [refs.created]: "CREATED_AT" }, { privateLetter: { [refs.stamped]: "CREATED_AT" } })).toEqual([
      expect.objectContaining({ severity: "problem", ref: refs.privateLetter, attributeRef: refs.stamped }),
    ]);
  });
});
