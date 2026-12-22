import { RAMEN_ELEMENT, RAMEN_MODEL, RamenModel } from "@ramen-suite/core";
import type { IMisoConfig } from "../../src/models/IMisoConfig.js";
import type { ModelContext } from "../../src/models/types.js";
import { createModelContext } from "../../src/utils/modelHelper.js";

/**
 * Builds a minimal model context for the tests: a `Letter` collection type with one attribute per filterable value
 * type (`title` String, `number` Integer, `sent` RAMEN's Date, `published` Boolean, `keywords` list of strings, `status` with
 * enum options), and a `Volume` refinement of `Letter`. The model is built with RAMEN core and imported the way the
 * config service does, so it stays valid when the library changes.
 *
 * @returns {{ context: ModelContext; letterRef: string; volumeRef: string }} The context and the refs of both types.
 */
function buildTestModelContext(): { context: ModelContext; letterRef: string; volumeRef: string } {
  const edition = RamenModel.create("Test edition");
  const letter = edition.createNode({ name: "Letter", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const volume = edition.createNode({ name: "Volume", refines: letter }).element;

  edition.createAttribute(letter, { name: "title", typeId: "String" });
  edition.createAttribute(letter, { name: "number", typeId: "Integer" });
  edition.createAttribute(letter, { name: "sent", typeId: `${RAMEN_MODEL.id}:${RAMEN_ELEMENT.DATE}` });
  edition.createAttribute(letter, { name: "published", typeId: "Boolean" });
  edition.createAttribute(letter, { name: "keywords", typeId: "String", bounds: { lowerBound: 0, upperBound: -1 } });
  edition.createAttribute(letter, {
    name: "status",
    typeId: "String",
    constraints: [
      { id: "StatusOptions001", name: "Status options", language: "json-schema", expression: { enum: ["draft", "final"] } },
    ],
  });

  const exported = edition.export();
  const config = {
    $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
    id: "testConfig",
    model: exported,
    general: { templates: [] },
    elements: { classifiers: {}, annotations: {} },
    editors: { text: { mappings: [] } },
  } as unknown as IMisoConfig;
  const modelId: string = edition.getModel().id;

  return {
    context: createModelContext(config, RamenModel.import(structuredClone(exported))),
    letterRef: `${modelId}:${letter.id}`,
    volumeRef: `${modelId}:${volume.id}`,
  };
}

const built = buildTestModelContext();

/** The model context of the tests' minimal model. */
export const testContext: ModelContext = built.context;

/** The ref of the `Letter` collection type of {@linkcode testContext}. */
export const testLetterRef: string = built.letterRef;

/** The ref of the `Volume` refinement of `Letter` in {@linkcode testContext}. */
export const testVolumeRef: string = built.volumeRef;
