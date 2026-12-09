import { describe, expect, test } from "vitest";
import { DataTypes, RAMEN_ELEMENT, RamenModel, Relation } from "@ramen-suite/core";
import { parseMisoConfig, type ConfigFinding } from "../../../../src/schemas/misoConfig.schema";
import { collectConfigWarnings } from "../../../../src/utils/helper/configChecks";
import { createModelContext } from "../../../../src/utils/helper/modelHelper";
import { addNativeShapes } from "../../../fixtures/nativeMappings";

/**
 * A model with required properties: `signature` on Letter (Collection), `flag` (Boolean) on Letter, `key` on the
 * annotation shape `persName`. The settings of the properties are given per test.
 */
function buildRequiredFieldsModel() {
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
    properties: [{ name: "key", typeId: DataTypes.String, bounds: required }],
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

  test("visible, editable properties are fine", () => {
    expect(unfillable({})).toEqual([]);
  });

  test("a hidden required property of a node type is reported", () => {
    expect(unfillable({ [refs.signature]: { name: "signature", visible: false } })).toEqual([
      expect.objectContaining({ ref: refs.letter, attributeRef: refs.signature, message: expect.stringContaining("hidden") }),
    ]);
  });

  test("a required property of an annotation type that isn't editable is reported", () => {
    expect(unfillable({}, { editable: false })).toEqual([
      expect.objectContaining({ ref: refs.persName, attributeRef: refs.key, message: expect.stringContaining("not editable") }),
    ]);
  });

  test("a required Boolean starts as false, so hiding it is fine", () => {
    expect(unfillable({ [refs.flag]: { name: "flag", visible: false } })).toEqual([]);
  });
});
