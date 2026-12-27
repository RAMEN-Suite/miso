import { DataTypes, RAMEN_ELEMENT, RAMEN_MODEL, RamenModel, type Relation } from "@ramen-suite/core";
import type { IMisoConfig } from "../../src/models/IMisoConfig.js";
import type { ModelContext } from "../../src/models/types.js";
import { checkConfigSettings } from "../../src/schemas/configBlocks.schema.js";
import { createModelContext } from "../../src/utils/modelHelper.js";

/** The refs of the elements of the test model, by a short name */
export type TestRefs = Record<
  | "letter"
  | "volume"
  | "draft"
  | "text"
  | "person"
  | "textFamily"
  | "noteFamily"
  | "otherFamily"
  | "persName"
  | "textCommentary"
  | "noteCommentary"
  | "onText"
  | "refersToPerson",
  string
>;

/**
 * Builds a minimal model context for the tests, with the model built by RAMEN core and imported the way the config
 * service does (so it stays valid when the library changes), and its settings checked like on load:
 * - Collection > Letter > Volume, and Collection > Draft on a separate branch. Letter has one attribute per filterable
 *   value type (`title` required String, `number` Integer, `sent` RAMEN's Date, `published` Boolean, `keywords` list of
 *   strings, `status` with enum options), a read-only `signature`, and `createdAt`/`modifiedAt` mapped to CREATED_AT and
 *   MODIFIED_AT.
 * - Content > Text with medium `text` and its body `text`, Entity > Person.
 * - The family TextAnnotation on Text with `persName` (property `key`, and `editedAt` mapped to MODIFIED_AT) and
 *   `commentary`; TextAnnotation refers to Person.
 * - The family NoteAnnotation on TextAnnotation (annotations on annotations) with another `commentary`.
 * - The family OtherTextAnnotation on Text, which has a `seg` like TextAnnotation.
 *
 * @returns {{ context: ModelContext; refs: TestRefs }} The context and the refs of its elements.
 * @throws {Error} If the settings have problems.
 */
function buildTestModelContext(): { context: ModelContext; refs: TestRefs } {
  const edition = RamenModel.create("Test edition");
  const dateTimeRef: string = `${RAMEN_MODEL.id}:${RAMEN_ELEMENT.DATE_TIME}`;

  const letter = edition.createNode({ name: "Letter", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const volume = edition.createNode({ name: "Volume", refines: letter }).element;
  const draft = edition.createNode({ name: "Draft", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const text = edition.createNode({ name: "Text", refines: RAMEN_ELEMENT.CONTENT }).element;
  const person = edition.createNode({ name: "Person", refines: RAMEN_ELEMENT.ENTITY }).element;
  const textFamily = edition.createNode({ name: "TextAnnotation", refines: RAMEN_ELEMENT.ANNOTATION }).element;
  const noteFamily = edition.createNode({ name: "NoteAnnotation", refines: RAMEN_ELEMENT.ANNOTATION }).element;
  const otherFamily = edition.createNode({ name: "OtherTextAnnotation", refines: RAMEN_ELEMENT.ANNOTATION }).element;

  edition.createAttribute(letter, { name: "title", typeId: DataTypes.String, bounds: { lowerBound: 1, upperBound: 1 } });
  edition.createAttribute(letter, { name: "number", typeId: DataTypes.Integer });
  edition.createAttribute(letter, { name: "sent", typeId: `${RAMEN_MODEL.id}:${RAMEN_ELEMENT.DATE}` });
  edition.createAttribute(letter, { name: "published", typeId: DataTypes.Boolean });
  edition.createAttribute(letter, { name: "keywords", typeId: DataTypes.String, bounds: { lowerBound: 0, upperBound: -1 } });
  edition.createAttribute(letter, {
    name: "status",
    typeId: DataTypes.String,
    constraints: [
      { id: "StatusOptions001", name: "Status options", language: "json-schema", expression: { enum: ["draft", "final"] } },
    ],
  });
  edition.createAttribute(letter, { name: "signature", typeId: DataTypes.String, isReadOnly: true });
  const createdAt = edition.createAttribute(letter, { name: "createdAt", typeId: dateTimeRef }).element;
  const modifiedAt = edition.createAttribute(letter, { name: "modifiedAt", typeId: dateTimeRef }).element;
  edition.createAttribute(text, { name: "text", typeId: DataTypes.String });

  const onText: Relation = edition.hasAnnotation(text, textFamily).element;
  const onAnnotation: Relation = edition.hasAnnotation(textFamily, noteFamily).element;
  const otherOnText: Relation = edition.hasAnnotation(text, otherFamily).element;
  const refersToPerson: Relation = edition.refersTo(textFamily, person).element;
  const incoming = (relation: Relation) => [
    { relations: [relation], direction: "incoming" as const, bounds: { lowerBound: 1, upperBound: 1 } },
  ];

  const persName = edition.createAnnotationShape({
    node: textFamily,
    type: "persName",
    properties: [
      { name: "key", typeId: DataTypes.String, bounds: { lowerBound: 0, upperBound: 1 } },
      { name: "editedAt", typeId: dateTimeRef, bounds: { lowerBound: 0, upperBound: 1 } },
    ],
    relations: [
      ...incoming(onText),
      { relations: [refersToPerson], direction: "outgoing", bounds: { lowerBound: 0, upperBound: 1 } },
    ],
  }).element;
  const textCommentary = edition.createAnnotationShape({
    node: textFamily,
    type: "commentary",
    relations: incoming(onText),
  }).element;
  const noteCommentary = edition.createAnnotationShape({
    node: noteFamily,
    type: "commentary",
    relations: incoming(onAnnotation),
  }).element;
  edition.createAnnotationShape({ node: textFamily, type: "seg", relations: incoming(onText) });
  edition.createAnnotationShape({ node: otherFamily, type: "seg", relations: incoming(otherOnText) });

  const modelId: string = edition.getModel().id;
  const ref = (element: { id: string }): string => `${modelId}:${element.id}`;
  const editedAtId: string | undefined = persName.properties.find((property) => property.name === "editedAt")?.id;
  const exported = edition.export();
  const config = {
    $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
    id: "testConfig",
    model: exported,
    general: { templates: [] },
    elements: {
      classifiers: {
        [ref(letter)]: {
          name: "Letter",
          attributes: {
            [ref(createdAt)]: { name: "createdAt", system: "CREATED_AT" },
            [ref(modifiedAt)]: { name: "modifiedAt", system: "MODIFIED_AT" },
          },
        },
        [ref(text)]: { name: "Text", medium: "text" },
      },
      annotations: {
        [ref(persName)]: {
          name: "persName",
          attributes: { [`${modelId}:${String(editedAtId)}`]: { name: "editedAt", system: "MODIFIED_AT" } },
        },
      },
    },
    editors: { text: { mappings: [] } },
  } as unknown as IMisoConfig;
  const context: ModelContext = createModelContext(config, RamenModel.import(structuredClone(exported)));
  const problems = checkConfigSettings(context).filter((finding) => finding.severity === "problem");

  if (problems.length > 0) {
    throw new Error(`The test config has problems: ${JSON.stringify(problems)}`);
  }

  return {
    context,
    refs: {
      letter: ref(letter),
      volume: ref(volume),
      draft: ref(draft),
      text: ref(text),
      person: ref(person),
      textFamily: ref(textFamily),
      noteFamily: ref(noteFamily),
      otherFamily: ref(otherFamily),
      persName: ref(persName),
      textCommentary: ref(textCommentary),
      noteCommentary: ref(noteCommentary),
      onText: ref(onText),
      refersToPerson: ref(refersToPerson),
    },
  };
}

const built = buildTestModelContext();

/** The model context of the tests' minimal model. */
export const testContext: ModelContext = built.context;

/** The refs of the elements of {@linkcode testContext}. */
export const testRefs: Readonly<TestRefs> = built.refs;
