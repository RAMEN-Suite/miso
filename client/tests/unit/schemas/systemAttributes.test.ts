import { describe, expect, test } from "vitest";
import { DataTypes, RAMEN_ELEMENT, RAMEN_MODEL, RamenModel, Relation } from "@ramen-suite/core";
import { checkConfig, type ConfigCheckResult, type ConfigFinding } from "../../../src/schemas/misoConfig.schema";
import {
  createModelContext,
  findShape,
  getNodeAttributes,
  getShapeProperties,
  isEditable,
  isProtectedAttribute,
  isSystemAttribute,
} from "../../../src/utils/helper/modelHelper";
import type { ModelAttribute, ModelContext } from "../../../src/models/types";
import { addNativeShapes } from "../../fixtures/nativeMappings";
import { BASE_NODE_REF } from "../../../src/config/ramen";

/**
 * A Letter with `created` and `changed` (DateTime), `editor` and the required `author` (String), `revisions` (a list of
 * DateTime) and `count` (Integer), a PrivateLetter refining it with its own `stamped` (DateTime), the text Content `Text`
 * with its body `text`, the annotation family `TextAnnotation` with `touched` (DateTime), and its shapes `persName` with
 * `seen` and `noted` (DateTime) and `label` (String), and `bibl` with `cited` (DateTime).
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
  const author = attribute(letter, "author", DataTypes.String, { lowerBound: 1, upperBound: 1 });
  const revisions = attribute(letter, "revisions", dateTime.id, { lowerBound: 0, upperBound: -1 });
  const count = attribute(letter, "count", DataTypes.Integer);
  const stamped = attribute(privateLetter, "stamped", dateTime.id);
  const body = attribute(text, "text", DataTypes.String);
  const touched = attribute(family, "touched", dateTime.id);
  const onText: Relation = edition.hasAnnotation(text, family).element;
  const persName = edition.createAnnotationShape({
    node: family,
    type: "persName",
    properties: [
      { name: "seen", typeId: dateTime.id, bounds: single },
      { name: "noted", typeId: dateTime.id, bounds: single },
      { name: "label", typeId: DataTypes.String, bounds: single },
    ],
    relations: [{ relations: [onText], direction: "incoming", bounds: { lowerBound: 1, upperBound: 1 } }],
  }).element;
  const bibl = edition.createAnnotationShape({
    node: family,
    type: "bibl",
    properties: [{ name: "cited", typeId: dateTime.id, bounds: single }],
    relations: [{ relations: [onText], direction: "incoming", bounds: { lowerBound: 1, upperBound: 1 } }],
  }).element;
  const { mappings, classifiers } = addNativeShapes(edition, text);
  const modelId: string = edition.getModel().id;
  const ref = (element: { id: string }): string => `${modelId}:${element.id}`;
  const baseCollection = RAMEN_MODEL.classifiers.find((classifier) => classifier.id === RAMEN_ELEMENT.COLLECTION);
  const collectionLabel =
    baseCollection && "attributes" in baseCollection
      ? baseCollection.attributes.find((candidate) => candidate.name === "label")
      : undefined;
  const refs = {
    letter: ref(letter),
    privateLetter: ref(privateLetter),
    persName: ref(persName),
    bibl: ref(bibl),
    text: ref(text),
    family: ref(family),
    touched: ref(touched),
    created: ref(created),
    changed: ref(changed),
    editor: ref(editor),
    author: ref(author),
    revisions: ref(revisions),
    count: ref(count),
    stamped: ref(stamped),
    seen: ref(persName.properties[0]),
    noted: ref(persName.properties[1]),
    label: ref(persName.properties[2]),
    body: ref(body),
    cited: ref(bibl.properties[0]),
    collectionLabel: `${RAMEN_MODEL.id}:${collectionLabel?.id}`,
  };

  /**
   * Checks a config with the given mappings.
   *
   * @param letter - System attributes of Letter's attributes, by attribute ref.
   * @param options - Further mappings.
   * @param options.privateLetter - Of PrivateLetter's attributes.
   * @param options.persName - Of persName's properties.
   * @param options.bibl - Of bibl's properties.
   * @param options.collection - Of the RAMEN base Collection's attributes.
   * @param options.text - Of Text's attributes.
   * @param options.family - Of TextAnnotation's attributes.
   */
  function check(
    letter: Record<string, string>,
    options: {
      privateLetter?: Record<string, string>;
      persName?: Record<string, string>;
      bibl?: Record<string, string>;
      collection?: Record<string, string>;
      text?: Record<string, string>;
      family?: Record<string, string>;
    } = {},
  ): ConfigCheckResult {
    const entries = (mapped: Record<string, string> = {}) =>
      Object.fromEntries(Object.entries(mapped).map(([attributeRef, system]) => [attributeRef, { name: "", system }]));

    return checkConfig({
      $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
      id: "systemAttributesTest",
      model: edition.export(),
      elements: {
        classifiers: {
          ...classifiers,
          [refs.text]: { ...classifiers[refs.text], attributes: entries(options.text) },
          [refs.family]: { name: "TextAnnotation", attributes: entries(options.family) },
          [BASE_NODE_REF.Collection]: { name: "Collection", attributes: entries(options.collection) },
          [refs.letter]: { name: "Letter", attributes: entries(letter) },
          [refs.privateLetter]: { name: "PrivateLetter", attributes: entries(options.privateLetter) },
        },
        annotations: {
          [refs.persName]: { name: "persName", attributes: entries(options.persName) },
          [refs.bibl]: { name: "bibl", attributes: entries(options.bibl) },
        },
      },
      editors: { text: { mappings } },
    });
  }

  /** The findings about system attributes of {@linkcode check} */
  function systemFindings(...args: Parameters<typeof check>): ConfigFinding[] {
    return check(...args).findings.filter((finding) => finding.path.endsWith(".system"));
  }

  return { refs, check, systemFindings };
}

/** An attribute of a node, inherited ones included */
function byName(context: ModelContext, nodeRef: string, name: string): ModelAttribute {
  const entry: ModelAttribute | undefined = getNodeAttributes(context, nodeRef).find(
    (candidate) => candidate.attribute.name === name,
  );

  if (!entry) {
    throw new Error(`No attribute "${name}" on ${nodeRef}.`);
  }

  return entry;
}

describe("system attributes", () => {
  const { refs, check, systemFindings } = buildModel();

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

  test("a system attribute mapped on a shape and its family node is a problem", () => {
    expect(systemFindings({}, { family: { [refs.touched]: "MODIFIED_AT" }, persName: { [refs.seen]: "MODIFIED_AT" } })).toEqual([
      expect.objectContaining({ severity: "problem", ref: refs.persName, attributeRef: refs.seen }),
    ]);
  });

  test("shapes of the same family may each map the same system attribute", () => {
    expect(systemFindings({}, { persName: { [refs.seen]: "MODIFIED_AT" }, bibl: { [refs.cited]: "MODIFIED_AT" } })).toEqual([]);
  });

  test("a required CREATED_BY is a warning", () => {
    expect(systemFindings({ [refs.author]: "CREATED_BY" })).toEqual([
      expect.objectContaining({ severity: "warning", attributeRef: refs.author, message: expect.stringContaining("required") }),
    ]);
  });

  test("system attributes are not editable, inherited ones included", () => {
    const { config, model } = check({ [refs.created]: "CREATED_AT" });

    if (!config || !model) {
      throw new Error("The test config is invalid.");
    }

    const context = createModelContext(config, model);

    expect(isSystemAttribute(context, byName(context, refs.privateLetter, "created"))).toBe(true);
    expect(isEditable(context, byName(context, refs.privateLetter, "created"))).toBe(false);
    expect(isEditable(context, byName(context, refs.letter, "count"))).toBe(true);
  });

  test("RAMEN base attributes and Content bodies are protected, the same names on a shape are not", () => {
    const { config, model } = check({});

    if (!config || !model) {
      throw new Error("The test config is invalid.");
    }

    const context = createModelContext(config, model);
    const shape = findShape(context, refs.persName);
    const shapeLabel = shape ? getShapeProperties(shape).find((entry) => entry.attribute.name === "label") : undefined;

    expect(isProtectedAttribute(context, byName(context, refs.letter, "label"))).toBe(true);
    expect(isProtectedAttribute(context, byName(context, refs.text, "text"))).toBe(true);
    expect(isProtectedAttribute(context, byName(context, refs.letter, "editor"))).toBe(false);
    expect(shapeLabel && isProtectedAttribute(context, shapeLabel)).toBe(false);
  });

  test("mapping a protected attribute is a problem", () => {
    expect(
      systemFindings({}, { collection: { [refs.collectionLabel]: "CREATED_BY" }, text: { [refs.body]: "CREATED_BY" } }),
    ).toEqual([
      expect.objectContaining({
        severity: "problem",
        attributeRef: refs.collectionLabel,
        message: expect.stringContaining("RAMEN"),
      }),
      expect.objectContaining({ severity: "problem", attributeRef: refs.body, message: expect.stringContaining("RAMEN") }),
    ]);
    expect(systemFindings({}, { persName: { [refs.label]: "CREATED_BY" } })).toEqual([]);
  });
});
