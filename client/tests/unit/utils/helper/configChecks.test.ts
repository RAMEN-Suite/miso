import { describe, expect, test } from "vitest";
import { DataTypes, RAMEN_ELEMENT, RamenModel, Relation } from "@ramen-suite/core";
import { parseMisoConfig, type ConfigFinding } from "../../../../src/schemas/misoConfig.schema";
import { collectConfigWarnings } from "../../../../src/utils/helper/configChecks";
import { createModelContext } from "../../../../src/utils/helper/modelHelper";
import { addNativeShapes } from "../../../fixtures/nativeMappings";
import { testConfig, testShapeRefByType } from "../../../fixtures/config";

/**
 * A model with required properties: `signature` on Letter (Collection), `flag` (Boolean) on Letter, `key` on the
 * annotation shape `persName`. The settings of the properties are given per test.
 *
 * @param options - How the model is built.
 * @param options.readOnlyKey - Whether `key` is read-only in the model.
 */
function buildRequiredFieldsModel({ readOnlyKey = false }: { readOnlyKey?: boolean } = {}) {
  const edition = RamenModel.create("Required fields test");
  const letter = edition.createNode({ name: "Letter", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const text = edition.createNode({ name: "Text", refines: RAMEN_ELEMENT.CONTENT }).element;
  const family = edition.createNode({ name: "TextAnnotation", refines: RAMEN_ELEMENT.ANNOTATION }).element;
  const required = { lowerBound: 1, upperBound: 1 };
  const signature = edition.createAttribute(letter, { name: "signature", typeId: DataTypes.String, bounds: required }).element;
  const flag = edition.createAttribute(letter, { name: "flag", typeId: DataTypes.Boolean, bounds: required }).element;
  const onText: Relation = edition.hasAnnotation(text, family).element;
  const persName = edition.createAnnotationShape({
    node: family,
    type: "persName",
    properties: [{ name: "key", typeId: DataTypes.String, bounds: required, isReadOnly: readOnlyKey }],
    relations: [{ relations: [onText], direction: "incoming", bounds: required }],
  }).element;
  const { mappings, classifiers } = addNativeShapes(edition, text);
  const modelId: string = edition.getModel().id;
  const ref = (element: { id: string }): string => `${modelId}:${element.id}`;
  const refs = {
    letter: ref(letter),
    signature: ref(signature),
    flag: ref(flag),
    persName: ref(persName),
    key: ref(persName.properties[0]),
  };

  /**
   * The warnings about properties that can never be filled in.
   *
   * @param letterAttributes - The attribute settings of Letter.
   * @param keySettings - The settings of `key` on `persName`.
   */
  function unfillable(letterAttributes: Record<string, unknown>, keySettings: Record<string, unknown> = {}): ConfigFinding[] {
    const { config, model } = parseMisoConfig({
      $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
      id: "requiredFieldsTest",
      model: edition.export(),
      general: { templates: [] },
      elements: {
        classifiers: { ...classifiers, [refs.letter]: { name: "Letter", attributes: letterAttributes } },
        annotations: { [refs.persName]: { name: "persName", attributes: { [refs.key]: { name: "key", ...keySettings } } } },
      },
      editors: { text: { mappings } },
    });

    if (!config || !model) {
      throw new Error("The test config is invalid");
    }

    return collectConfigWarnings(createModelContext(config, model)).filter((finding) => finding.attributeRef);
  }

  return { refs, unfillable };
}

describe("required properties that can never be filled in", () => {
  const { refs, unfillable } = buildRequiredFieldsModel();

  test("properties that are neither hidden nor read-only are fine", () => {
    expect(unfillable({})).toEqual([]);
  });

  test("a hidden required property of a node type is reported", () => {
    expect(unfillable({ [refs.signature]: { name: "signature", hidden: true } })).toEqual([
      expect.objectContaining({ ref: refs.letter, attributeRef: refs.signature, message: expect.stringContaining("hidden") }),
    ]);
  });

  test("a required property of an annotation type that is read-only in the model is reported", () => {
    const readOnly = buildRequiredFieldsModel({ readOnlyKey: true });

    expect(readOnly.unfillable({})).toEqual([
      expect.objectContaining({
        ref: readOnly.refs.persName,
        attributeRef: readOnly.refs.key,
        message: expect.stringContaining("not editable"),
      }),
    ]);
  });

  test("a required Boolean starts as false, so hiding it is fine", () => {
    expect(unfillable({ [refs.flag]: { name: "flag", hidden: true } })).toEqual([]);
  });
});

describe("groups", () => {
  /**
   * The group warnings of the test config whose annotation entries have the given groups.
   *
   * @param {Record<string, string>} groupByType - The group of each annotation type.
   */
  function groupWarnings(groupByType: Record<string, string>): ConfigFinding[] {
    const annotations = structuredClone(testConfig.config.elements.annotations);

    for (const [type, group] of Object.entries(groupByType)) {
      annotations[testShapeRefByType[type]] = { ...annotations[testShapeRefByType[type]], name: type, group };
    }

    const config = { ...testConfig.config, elements: { ...testConfig.config.elements, annotations } };

    return collectConfigWarnings(createModelContext(config, testConfig.model)).filter((finding) =>
      finding.path.endsWith(".group"),
    );
  }

  test("a group on an inline type is fine", () => {
    expect(groupWarnings({ add: "edition" })).toEqual([]);
  });

  test("a group on a mapped type or one with extent blocks is reported as ignored", () => {
    const warnings: ConfigFinding[] = groupWarnings({ p: "structure", opener: "edition" });

    expect(warnings.map((finding) => finding.ref).toSorted()).toEqual(
      [testShapeRefByType.p, testShapeRefByType.opener].toSorted(),
    );
  });
});
