import { describe, expect, test } from "vitest";
import { DataTypes, RAMEN_ELEMENT, RAMEN_MODEL, RamenModel, Relation } from "@ramen-suite/core";
import { BASE_NODE_LABEL_BY_REF, BASE_NODE_LABELS, BASE_NODE_REF } from "../../../../src/config/ramen";
import type { ModelAnnotationShape, ModelAttribute, ModelContext } from "../../../../src/models/types";
import { checkConfig, parseMisoConfig, type ConfigFinding } from "../../../../src/schemas/misoConfig.schema";
import { NATIVE_TYPES } from "../../../../src/editors/text/src/config/constants";
import {
  createModelContext,
  familyRefOf,
  findShape,
  getContentMedium,
  getInvalidItemIndexes,
  getMissingReferences,
  getNodeAttributes,
  getNodeConfig,
  isVisible,
  getReferenceTargetRefs,
  requiresParent,
  requiresReferences,
  resolveClassifierRef,
  resolveRelationRef,
  resolveShapeRef,
  getTextShapes,
  shapeRefOf,
  validateValue,
} from "../../../../src/utils/helper/modelHelper";
import { addNativeShapes } from "../../../fixtures/nativeMappings";
import ConfigValidationError from "../../../../src/errors/configValidation.error";

/**
 * A model for the resolution of stored names:
 * - Collection > Letter > DraftLetter, and Collection > Volume on a separate branch
 * - Content > Text, Entity > Person
 * - the family TextAnnotation on Text, with `persName` and `commentary`
 * - the family NoteAnnotation on TextAnnotation (annotations on annotations), with another `commentary`
 * - the family OtherTextAnnotation on Text, which also has a `seg` like TextAnnotation
 */
function buildResolutionTestModel() {
  const edition = RamenModel.create("Resolution test");
  const letter = edition.createNode({ name: "Letter", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const draftLetter = edition.createNode({ name: "DraftLetter", refines: letter }).element;
  const volume = edition.createNode({ name: "Volume", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const text = edition.createNode({ name: "Text", refines: RAMEN_ELEMENT.CONTENT }).element;
  const person = edition.createNode({ name: "Person", refines: RAMEN_ELEMENT.ENTITY }).element;
  const textFamily = edition.createNode({ name: "TextAnnotation", refines: RAMEN_ELEMENT.ANNOTATION }).element;
  const noteFamily = edition.createNode({ name: "NoteAnnotation", refines: RAMEN_ELEMENT.ANNOTATION }).element;
  const otherFamily = edition.createNode({ name: "OtherTextAnnotation", refines: RAMEN_ELEMENT.ANNOTATION }).element;

  const onText = edition.hasAnnotation(text, textFamily).element;
  const onAnnotation = edition.hasAnnotation(textFamily, noteFamily).element;
  const otherOnText = edition.hasAnnotation(text, otherFamily).element;
  const incoming = (relation: Relation) => [
    { relations: [relation], direction: "incoming" as const, bounds: { lowerBound: 1, upperBound: 1 } },
  ];

  const persName = edition.createAnnotationShape({ node: textFamily, type: "persName", relations: incoming(onText) });
  const textCommentary = edition.createAnnotationShape({ node: textFamily, type: "commentary", relations: incoming(onText) });
  const noteCommentary = edition.createAnnotationShape({
    node: noteFamily,
    type: "commentary",
    relations: incoming(onAnnotation),
  });
  edition.createAnnotationShape({ node: textFamily, type: "seg", relations: incoming(onText) });
  edition.createAnnotationShape({ node: otherFamily, type: "seg", relations: incoming(otherOnText) });

  const { mappings, classifiers } = addNativeShapes(edition, text);
  const { config, model } = parseMisoConfig({
    $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
    id: "resolutionTest",
    model: edition.export(),
    general: { templates: [] },
    elements: { classifiers, annotations: {} },
    editors: { text: { mappings } },
  });
  const modelId: string = edition.getModel().id;
  const ref = (element: { id: string }): string => `${modelId}:${element.id}`;

  return {
    context: createModelContext(config, model),
    refs: {
      letter: ref(letter),
      draftLetter: ref(draftLetter),
      volume: ref(volume),
      text: ref(text),
      person: ref(person),
      textFamily: ref(textFamily),
      noteFamily: ref(noteFamily),
      persName: ref(persName.element),
      textCommentary: ref(textCommentary.element),
      noteCommentary: ref(noteCommentary.element),
    },
  };
}

const { context, refs } = buildResolutionTestModel();

describe("RAMEN base nodes", () => {
  test("their labels are their names in RAMEN's reference model", () => {
    expect([...BASE_NODE_LABELS].sort()).toEqual(["Annotation", "Collection", "Content", "Entity"]);
    expect(BASE_NODE_LABEL_BY_REF[BASE_NODE_REF.Content]).toBe("Content");
  });
});

describe("resolveClassifierRef", () => {
  test.for([
    [["Collection", "Letter"], "letter"],
    [["Collection", "Letter", "DraftLetter"], "draftLetter"],
    [["DraftLetter", "Collection"], "draftLetter"],
    [["Collection", "DraftLetter"], "draftLetter"],
    [["Content", "Text"], "text"],
    [["Entity", "Person"], "person"],
  ] as const)("%j resolves to the most specific type (%s)", ([labels, expected]) => {
    expect(resolveClassifierRef(context, [...labels])).toEqual({ ref: refs[expected] });
  });

  test("ignores labels that name no node type", () => {
    expect(resolveClassifierRef(context, ["Content", "Text", "Section"])).toEqual({ ref: refs.text });
  });

  test("resolves a node with only a base label to the base node", () => {
    expect(resolveClassifierRef(context, ["Entity"])).toEqual({ ref: BASE_NODE_REF.Entity });
  });

  test("gives no ref for labels on separate branches", () => {
    const resolution = resolveClassifierRef(context, ["Collection", "Letter", "Volume"]);

    expect(resolution.ref).toBeNull();
    expect(resolution.problem).toContain("separate branches");
  });

  test("gives no ref if no label names a node type", () => {
    const resolution = resolveClassifierRef(context, ["Character"]);

    expect(resolution.ref).toBeNull();
    expect(resolution.problem).toContain("Character");
  });
});

describe("resolveShapeRef", () => {
  test("resolves a type on its carrier", () => {
    expect(resolveShapeRef(context, refs.text, "persName")).toEqual({ ref: refs.persName });
  });

  test("tells shapes with the same type apart by their carrier", () => {
    expect(resolveShapeRef(context, refs.text, "commentary")).toEqual({ ref: refs.textCommentary });
    expect(resolveShapeRef(context, refs.textFamily, "commentary")).toEqual({ ref: refs.noteCommentary });
  });

  test("the annotation's classifier is the family of its shape", () => {
    const shape: ModelAnnotationShape | undefined = findShape(context, refs.noteCommentary);

    expect(shape && familyRefOf(shape)).toBe(refs.noteFamily);
  });

  test("gives no ref for a type the carrier may not have", () => {
    const resolution = resolveShapeRef(context, refs.text, "unknown");

    expect(resolution.ref).toBeNull();
    expect(resolution.problem).toContain("Text");
  });

  test("gives no ref if the carrier may have several shapes of the type", () => {
    const resolution = resolveShapeRef(context, refs.text, "seg");

    expect(resolution.ref).toBeNull();
    expect(resolution.problem).toContain("Several");
  });
});

describe("getTextShapes", () => {
  test("keeps every shape of the Content carriers, also several with the same type", () => {
    const segShapes: ModelAnnotationShape[] = getTextShapes(context).filter((shape) => shape.type === "seg");

    expect(segShapes).toHaveLength(2);
  });
});

/**
 * A text annotation type `rs` that may refer to at most one Person (or a refinement) and to any number of Letters,
 * each rule counted on its own.
 *
 * @param personBounds - Bounds of the Person rule, `0..1` by default.
 */
function buildReferenceTestModel(personBounds = { lowerBound: 0, upperBound: 1 }) {
  const edition = RamenModel.create("Reference test");
  const letter = edition.createNode({ name: "Letter", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const text = edition.createNode({ name: "Text", refines: RAMEN_ELEMENT.CONTENT }).element;
  const person = edition.createNode({ name: "Person", refines: RAMEN_ELEMENT.ENTITY }).element;
  const saint = edition.createNode({ name: "Saint", refines: person }).element;
  const family = edition.createNode({ name: "TextAnnotation", refines: RAMEN_ELEMENT.ANNOTATION }).element;

  const onText: Relation = edition.hasAnnotation(text, family).element;
  const refersToPerson: Relation = edition.refersTo(family, person).element;
  const refersToLetter: Relation = edition.refersTo(family, letter).element;

  const rs = edition.createAnnotationShape({
    node: family,
    type: "rs",
    relations: [
      { relations: [onText], direction: "incoming", bounds: { lowerBound: 1, upperBound: 1 } },
      { relations: [refersToPerson], direction: "outgoing", bounds: personBounds },
      { relations: [refersToLetter], direction: "outgoing", bounds: { lowerBound: 0, upperBound: -1 } },
    ],
  });

  const { mappings, classifiers } = addNativeShapes(edition, text);
  const { config, model } = parseMisoConfig({
    $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
    id: "referenceTest",
    model: edition.export(),
    general: { templates: [] },
    elements: { classifiers, annotations: {} },
    editors: { text: { mappings } },
  });
  const modelId: string = edition.getModel().id;
  const ref = (element: { id: string }): string => `${modelId}:${element.id}`;

  return {
    context: createModelContext(config, model),
    refs: {
      family: ref(family),
      letter: ref(letter),
      person: ref(person),
      refersToPerson: ref(refersToPerson),
      saint: ref(saint),
      rs: ref(rs.element),
    },
  };
}

/** {@linkcode findShape}, failing the test if the model has no shape for the ref */
function requireShape(context: ModelContext, ref: string): ModelAnnotationShape {
  const shape: ModelAnnotationShape | undefined = findShape(context, ref);

  if (!shape) {
    throw new Error(`The test model has no shape ${ref}`);
  }

  return shape;
}

describe("getReferenceTargetRefs, getMissingReferences", () => {
  const reference = buildReferenceTestModel();
  const shape = requireShape(reference.context, reference.refs.rs);

  test("lists the targets of the outgoing REFERS_TO rules", () => {
    expect(getReferenceTargetRefs(reference.context, shape).toSorted()).toEqual(
      [reference.refs.person, reference.refs.letter].toSorted(),
    );
  });

  test("leaves out the targets of a rule whose upper bound is reached, a refinement counts for its target", () => {
    expect(getReferenceTargetRefs(reference.context, shape, [reference.refs.saint])).toEqual([reference.refs.letter]);
  });

  test("a required rule is missing until a reference to its target (or a refinement) exists", () => {
    const required = buildReferenceTestModel({ lowerBound: 1, upperBound: 1 });
    const requiredShape = requireShape(required.context, required.refs.rs);

    expect(requiresReferences(required.context, requiredShape)).toBe(true);
    expect(getMissingReferences(required.context, requiredShape, [required.refs.letter])).toEqual([
      { targetRefs: [required.refs.person], missing: 1 },
    ]);
    expect(getMissingReferences(required.context, requiredShape, [required.refs.saint])).toEqual([]);
  });

  test("optional rules are never missing", () => {
    expect(requiresReferences(reference.context, shape)).toBe(false);
    expect(getMissingReferences(reference.context, shape, [])).toEqual([]);
  });

  test("keeps the targets of an unbounded rule", () => {
    expect(getReferenceTargetRefs(reference.context, shape, [reference.refs.letter, reference.refs.letter]).toSorted()).toEqual(
      [reference.refs.person, reference.refs.letter].toSorted(),
    );
  });
});

describe("resolveRelationRef", () => {
  const reference = buildReferenceTestModel();

  test("a reference to a refinement resolves to the relation declared for its ancestor", () => {
    expect(resolveRelationRef(reference.context, reference.refs.family, "REFERS_TO", reference.refs.saint)).toEqual({
      ref: reference.refs.refersToPerson,
    });
  });

  test("falls back to the relation of the RAMEN base nodes", () => {
    const collectionPartOfCollection = RAMEN_MODEL.relations.find(
      (relation) =>
        relation.name === "PART_OF" &&
        relation.from.nodeId === RAMEN_ELEMENT.COLLECTION &&
        relation.to.nodeId === RAMEN_ELEMENT.COLLECTION,
    );

    expect(resolveRelationRef(reference.context, reference.refs.letter, "PART_OF", reference.refs.letter).ref).toBe(
      `${RAMEN_MODEL.id}:${collectionPartOfCollection?.id}`,
    );
  });
});

describe("requiresParent", () => {
  const edition = RamenModel.create("Parent test");
  const volume = edition.createNode({ name: "Volume", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const letter = edition.createNode({ name: "Letter", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const draftLetter = edition.createNode({ name: "DraftLetter", refines: letter }).element;
  const text = edition.createNode({ name: "Text", refines: RAMEN_ELEMENT.CONTENT }).element;
  const letterInVolume: Relation = edition.partOf(letter, volume).element;
  const { mappings, classifiers } = addNativeShapes(edition, text);
  const file = edition.export();
  const modelId: string = edition.getModel().id;
  const ref = (element: { id: string }): string => `${modelId}:${element.id}`;

  // `partOf` has no bounds option: every Letter needs a Volume
  const relations = file.relations.map((relation) =>
    relation.id === letterInVolume.id
      ? { ...relation, to: { ...relation.to, bounds: { lowerBound: 1, upperBound: 1 } } }
      : relation,
  );

  const { config, model } = parseMisoConfig({
    $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
    id: "parentTest",
    model: { ...file, relations },
    general: { templates: [] },
    elements: { classifiers, annotations: {} },
    editors: { text: { mappings } },
  });
  const parentContext: ModelContext = createModelContext(config, model);

  test("a type whose PART_OF requires a parent, and its refinements, can't be at the top level", () => {
    expect(requiresParent(parentContext, ref(letter))).toBe(true);
    expect(requiresParent(parentContext, ref(draftLetter))).toBe(true);
  });

  test("RAMEN's base PART_OF requires no parent", () => {
    expect(requiresParent(parentContext, ref(volume))).toBe(false);
    expect(requiresParent(parentContext, ref(text))).toBe(false);
  });
});

describe("getInvalidItemIndexes and validateValue", () => {
  const edition = RamenModel.create("List test");
  const letter = edition.createNode({ name: "Letter", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const text = edition.createNode({ name: "Text", refines: RAMEN_ELEMENT.CONTENT }).element;
  edition.createAttribute(letter, { name: "pages", typeId: DataTypes.Integer, bounds: { lowerBound: 2, upperBound: -1 } });
  const { mappings, classifiers } = addNativeShapes(edition, text);
  const { config, model } = parseMisoConfig({
    $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
    id: "listTest",
    model: edition.export(),
    general: { templates: [] },
    elements: { classifiers, annotations: {} },
    editors: { text: { mappings } },
  });
  const listContext: ModelContext = createModelContext(config, model);
  // Without the base node's attributes, `pages` is the only one
  const [pages] = getNodeAttributes(listContext, `${edition.getModel().id}:${letter.id}`, true);

  test("empty items and items of the wrong type are invalid", () => {
    expect(getInvalidItemIndexes(listContext, pages, [1, null, "x", 2.5, 3])).toEqual(new Set([1, 2, 3]));
  });

  test("the number of items is no item error", () => {
    expect(getInvalidItemIndexes(listContext, pages, [1])).toEqual(new Set());
  });

  test("an attribute RAMEN core doesn't know on the node is a broken config, not an invalid value", () => {
    const unknown: ModelAttribute = { ...pages, attribute: { ...pages.attribute, name: "unknown" } };

    expect(() => validateValue(listContext, unknown, [1, 2])).toThrow(ConfigValidationError);
    expect(() => getInvalidItemIndexes(listContext, unknown, [1, 2])).toThrow(ConfigValidationError);
  });
});

/**
 * A model for the settings by ref: Letter (Collection) declares `sentDate`, DraftLetter refines Letter, and the text
 * annotation family has the shape `persName` with a property `key`.
 */
function buildSettingsTestModel() {
  const edition = RamenModel.create("Settings test");
  const letter = edition.createNode({ name: "Letter", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const draftLetter = edition.createNode({ name: "DraftLetter", refines: letter }).element;
  const text = edition.createNode({ name: "Text", refines: RAMEN_ELEMENT.CONTENT }).element;
  const family = edition.createNode({ name: "TextAnnotation", refines: RAMEN_ELEMENT.ANNOTATION }).element;
  const sentDate = edition.createAttribute(letter, {
    name: "sentDate",
    typeId: DataTypes.String,
    bounds: { lowerBound: 0, upperBound: 1 },
  }).element;
  const onText: Relation = edition.hasAnnotation(text, family).element;
  const persName = edition.createAnnotationShape({
    node: family,
    type: "persName",
    properties: [{ name: "key", typeId: DataTypes.String, bounds: { lowerBound: 0, upperBound: 1 } }],
    relations: [{ relations: [onText], direction: "incoming", bounds: { lowerBound: 1, upperBound: 1 } }],
  }).element;
  const { mappings, classifiers } = addNativeShapes(edition, text);
  const modelId: string = edition.getModel().id;
  const ref = (element: { id: string }): string => `${modelId}:${element.id}`;

  /**
   * Parses a config of the model with the given `elements`; the entry that makes `Text` a text Content is always added.
   *
   * @param elements - The element settings.
   * @param withMappings - The native mappings, all by default.
   */
  function parse(
    elements: { classifiers: Record<string, unknown>; annotations: Record<string, unknown> },
    withMappings: unknown[] = mappings,
  ) {
    return parseMisoConfig({
      $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
      id: "settingsTest",
      model: edition.export(),
      general: { templates: [] },
      elements: { ...elements, classifiers: { ...classifiers, ...elements.classifiers } },
      editors: { text: { mappings: withMappings } },
    });
  }

  return {
    mappings,
    parse,
    refs: {
      text: ref(text),
      letter: ref(letter),
      draftLetter: ref(draftLetter),
      sentDate: ref(sentDate),
      persName: ref(persName),
      key: ref(persName.properties[0]),
    },
  };
}

describe("settings by ref", () => {
  const { mappings, parse, refs } = buildSettingsTestModel();

  /**
   * The messages of the problems a parse fails with.
   *
   * @param run - The parse, expected to throw a `ConfigValidationError`.
   */
  function problemsOf(run: () => unknown): string[] {
    try {
      run();
    } catch (error: unknown) {
      if (error instanceof ConfigValidationError) {
        return error.findings.filter((finding) => finding.severity === "problem").map((finding) => finding.message);
      }

      throw error;
    }

    throw new Error("The parse didn't fail.");
  }

  test("every native type of the text editor needs a mapping", () => {
    const withoutParagraph = mappings.filter((mapping) => mapping.native !== "paragraph");

    expect(problemsOf(() => parse({ classifiers: {}, annotations: {} }, withoutParagraph))).toContainEqual(
      expect.stringContaining('the native type "paragraph" is not mapped to an annotation shape'),
    );
  });

  test("an attribute's settings on its declaring node apply to subtypes", () => {
    const { config, model, warnings } = parse({
      classifiers: {
        [refs.letter]: {
          name: "Letter",
          appearance: { icon: "mail" },
          attributes: { [refs.sentDate]: { name: "sentDate", visible: false } },
        },
      },
      annotations: {},
    });
    const context: ModelContext = createModelContext(config, model);
    const sentDate: ModelAttribute | undefined = getNodeAttributes(context, refs.draftLetter).find(
      (entry) => entry.attribute.name === "sentDate",
    );

    expect(warnings).toEqual([]);
    expect(getNodeConfig(context, refs.letter)?.appearance?.icon).toBe("mail");
    expect(sentDate && isVisible(context, sentDate)).toBe(false);
  });

  test("an entry of a removed element and an outdated name hint only warn", () => {
    const { warnings } = parse({
      classifiers: { [refs.letter]: { name: "Brief" }, "unknownModel:unknownId": { name: "Gone" } },
      annotations: {},
    });

    expect(warnings).toHaveLength(2);
    expect(warnings.join("\n")).toContain('"Brief"');
    expect(warnings.join("\n")).toContain("unknownModel:unknownId");
  });

  test("a ref of another kind than its section is fatal", () => {
    expect(problemsOf(() => parse({ classifiers: { [refs.persName]: { name: "persName" } }, annotations: {} }))).toContainEqual(
      expect.stringContaining("not a node classifier"),
    );
  });

  test("an attribute the element doesn't declare itself only warns", () => {
    const { warnings } = parse({
      classifiers: {},
      annotations: { [refs.persName]: { name: "persName", attributes: { [refs.sentDate]: { name: "sentDate" } } } },
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("declares no such attribute");
  });

  test("a Content refinement needs a medium", () => {
    expect(problemsOf(() => parse({ classifiers: { [refs.text]: { name: "Text" } }, annotations: {} }))).toContainEqual(
      expect.stringContaining("has no medium"),
    );
  });

  test("kind-specific options are checked per section", () => {
    expect(() =>
      parse({
        classifiers: { [refs.letter]: { name: "Letter", controls: { shortcut: "Mod-l" } } },
        annotations: {},
      }),
    ).toThrow();
  });
});

/**
 * A model for the media of Content types: Content > Text > Transcription, where Text carries the native shapes, and
 * Content > Scan, Content > Note, which carry none. By default Text is a text Content, Scan and Note are image Contents.
 */
function buildMediaTestModel() {
  const edition = RamenModel.create("Media test");
  const text = edition.createNode({ name: "Text", refines: RAMEN_ELEMENT.CONTENT }).element;
  const transcription = edition.createNode({ name: "Transcription", refines: text }).element;
  const scan = edition.createNode({ name: "Scan", refines: RAMEN_ELEMENT.CONTENT }).element;
  const note = edition.createNode({ name: "Note", refines: RAMEN_ELEMENT.CONTENT }).element;
  const imageFamily = edition.createNode({ name: "ImageAnnotation", refines: RAMEN_ELEMENT.ANNOTATION }).element;
  const onScan: Relation = edition.hasAnnotation(scan, imageFamily).element;
  const zone = edition.createAnnotationShape({
    node: imageFamily,
    type: "zone",
    relations: [{ relations: [onScan], direction: "incoming", bounds: { lowerBound: 1, upperBound: 1 } }],
  }).element;
  const { mappings, classifiers } = addNativeShapes(edition, text);
  const modelId: string = edition.getModel().id;
  const ref = (element: { id: string }): string => `${modelId}:${element.id}`;
  const refs = { text: ref(text), transcription: ref(transcription), scan: ref(scan), note: ref(note), zone: ref(zone) };

  /**
   * Checks a config of the model, with the given classifier entries over the default ones.
   *
   * @param entries - Classifier entries by ref.
   */
  function check(entries: Record<string, unknown> = {}) {
    return checkConfig({
      $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
      id: "mediaTest",
      model: edition.export(),
      general: { templates: [] },
      elements: {
        classifiers: {
          ...classifiers,
          [refs.scan]: { name: "Scan", medium: "image" },
          [refs.note]: { name: "Note", medium: "image" },
          ...entries,
        },
        annotations: {},
      },
      editors: { text: { mappings } },
    });
  }

  /** The problems of {@linkcode check} */
  const problemsOf = (entries: Record<string, unknown> = {}): ConfigFinding[] =>
    check(entries).findings.filter((finding) => finding.severity === "problem");

  return { refs, check, problemsOf };
}

describe("media of Content types", () => {
  const { refs, check, problemsOf } = buildMediaTestModel();

  test("a medium is forwarded down the refinement chain, with the carried shapes", () => {
    const { config, model } = check();

    expect(problemsOf()).toEqual([]);
    expect(config && model && getContentMedium(createModelContext(config, model), refs.transcription)).toBe("text");
  });

  test("only text Content types carry text shapes", () => {
    const { config, model } = check();
    const textShapeRefs: string[] = config && model ? getTextShapes(createModelContext(config, model)).map(shapeRefOf) : [];

    expect(textShapeRefs.length).toBeGreaterThan(0);
    expect(textShapeRefs).not.toContain(refs.zone);
  });

  test("RAMEN's Content node has no medium and isn't checked", () => {
    const { config, model } = check();

    expect(config && model && getContentMedium(createModelContext(config, model), BASE_NODE_REF.Content)).toBeUndefined();
    expect(problemsOf().filter((finding) => finding.ref === BASE_NODE_REF.Content)).toEqual([]);
  });

  test("a medium on RAMEN's Content node is a problem", () => {
    const problems: ConfigFinding[] = problemsOf({ [BASE_NODE_REF.Content]: { name: "Content", medium: "text" } });

    expect(problems).toEqual([
      expect.objectContaining({ ref: BASE_NODE_REF.Content, message: expect.stringContaining("has no medium") }),
    ]);
  });

  test("a Content refinement without a medium is a problem", () => {
    const problems: ConfigFinding[] = problemsOf({ [refs.scan]: { name: "Scan" } });

    expect(problems).toEqual([expect.objectContaining({ ref: refs.scan, message: expect.stringContaining("has no medium") })]);
  });

  test("a refinement can't change the medium it inherits", () => {
    const problems: ConfigFinding[] = problemsOf({ [refs.transcription]: { name: "Transcription", medium: "image" } });

    expect(problems).toEqual([
      expect.objectContaining({ ref: refs.transcription, message: expect.stringContaining('differs from "text" of "Text"') }),
    ]);
  });

  test("a refinement may repeat the medium it inherits", () => {
    expect(problemsOf({ [refs.transcription]: { name: "Transcription", medium: "text" } })).toEqual([]);
  });

  test("a text Content must carry the shape of every native mapping", () => {
    const problems: ConfigFinding[] = problemsOf({ [refs.note]: { name: "Note", medium: "text" } });

    expect(problems).toHaveLength(NATIVE_TYPES.length);
    expect(problems.every((finding) => finding.ref === refs.note)).toBe(true);
    expect(problems.map((finding) => finding.message).join("\n")).toContain('mapped to the native type "paragraph"');
  });
});
