import { RAMEN_ELEMENT, RAMEN_MODEL } from "@ramen-suite/core";
import { describe, expect, test } from "vitest";
import ConfigInvalidError from "../../../src/errors/configInvalid.error.js";
import type { ModelAnnotationShape, ModelAttribute, ModelContext } from "../../../src/models/types.js";
import {
  attributeRefOf,
  collectConfigWarnings,
  familyRefOf,
  findAttribute,
  findShape,
  getBaseNodeRef,
  getContentMedium,
  getNodeAttributes,
  getOptions,
  getRefinements,
  getShapeProperties,
  getSystemAttributeScopes,
  getTextShapes,
  getValueType,
  isEditable,
  isEmptyValue,
  isList,
  isProtectedAttribute,
  isRequired,
  isSystemAttribute,
  qualify,
  resolveClassifierRef,
  resolveRelationRef,
  resolveShapeRef,
  validateValue,
} from "../../../src/utils/modelHelper.js";
import { BASE_NODE_REF } from "../../../src/utils/ramen.js";
import { testContext as context, testRefs as refs } from "../../fixtures/modelContext.js";

/**
 * An attribute of a node type (own or inherited), failing the test if it has none of that name.
 *
 * @param {string} nodeRef - Qualified ref of the node type.
 * @param {string} name - The attribute name.
 * @returns {ModelAttribute} The attribute.
 */
function attributeOf(nodeRef: string, name: string): ModelAttribute {
  const entry: ModelAttribute | undefined = getNodeAttributes(context, nodeRef).find(({ attribute }) => attribute.name === name);

  if (!entry) {
    throw new Error(`The test model has no attribute "${name}" on ${nodeRef}`);
  }

  return entry;
}

/**
 * {@linkcode findShape}, failing the test if the model has no shape for the ref.
 *
 * @param {string} ref - Qualified ref of the shape.
 * @returns {ModelAnnotationShape} The shape.
 */
function requireShape(ref: string): ModelAnnotationShape {
  const shape: ModelAnnotationShape | undefined = findShape(context, ref);

  if (!shape) {
    throw new Error(`The test model has no shape ${ref}`);
  }

  return shape;
}

/**
 * A property of an annotation shape, failing the test if it has none of that name.
 *
 * @param {string} shapeRef - Qualified ref of the shape.
 * @param {string} name - The property name.
 * @returns {ModelAttribute} The property.
 */
function shapePropertyOf(shapeRef: string, name: string): ModelAttribute {
  const entry: ModelAttribute | undefined = getShapeProperties(requireShape(shapeRef)).find(
    ({ attribute }) => attribute.name === name,
  );

  if (!entry) {
    throw new Error(`The test model has no property "${name}" on ${shapeRef}`);
  }

  return entry;
}

describe("resolveClassifierRef", () => {
  test.for([
    [["Collection", "Letter"], "letter"],
    [["Collection", "Letter", "Volume"], "volume"],
    [["Volume", "Collection"], "volume"],
    [["Collection", "Volume"], "volume"],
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
    const resolution = resolveClassifierRef(context, ["Collection", "Letter", "Draft"]);

    expect(resolution.ref).toBeNull();
    expect(resolution.problem).toContain("separate branches");
  });

  test("gives no ref if no label names a node type", () => {
    const resolution = resolveClassifierRef(context, ["Section"]);

    expect(resolution.ref).toBeNull();
    expect(resolution.problem).toContain("Section");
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
    expect(familyRefOf(requireShape(refs.noteCommentary))).toBe(refs.noteFamily);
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

describe("resolveRelationRef", () => {
  test("resolves to the relation declared between the classifiers", () => {
    expect(resolveRelationRef(context, refs.text, "HAS_ANNOTATION", refs.textFamily)).toEqual({ ref: refs.onText });
  });

  test("falls back to the relation of the RAMEN base nodes", () => {
    const collectionPartOfCollection = RAMEN_MODEL.relations.find(
      (relation) =>
        relation.name === "PART_OF" &&
        relation.from.nodeId === RAMEN_ELEMENT.COLLECTION &&
        relation.to.nodeId === RAMEN_ELEMENT.COLLECTION,
    );

    expect(resolveRelationRef(context, refs.volume, "PART_OF", refs.letter).ref).toBe(
      `${RAMEN_MODEL.id}:${collectionPartOfCollection?.id}`,
    );
  });

  test("gives no ref for a relationship type the model doesn't allow", () => {
    const resolution = resolveRelationRef(context, refs.person, "KNOWS", refs.letter);

    expect(resolution.ref).toBeNull();
    expect(resolution.problem).toContain("No relation KNOWS from Person to Letter");
  });
});

describe("getTextShapes", () => {
  test("holds the shapes text Contents carry, also several with the same type, but none carried by annotations", () => {
    const shapes: ModelAnnotationShape[] = getTextShapes(context);

    expect(shapes.filter((shape) => shape.type === "seg")).toHaveLength(2);
    expect(shapes.map((shape) => `${shape.modelId}:${shape.id}`)).not.toContain(refs.noteCommentary);
  });
});

describe("lineage", () => {
  test("getBaseNodeRef gives the RAMEN base node of a refinement, also over several levels", () => {
    expect(getBaseNodeRef(context, refs.volume)).toBe(BASE_NODE_REF.Collection);
  });

  test("getRefinements lists the refinements of a base node, without the base node", () => {
    expect(getRefinements(context, BASE_NODE_REF.Collection).map(({ ref }) => ref)).toEqual([
      refs.letter,
      refs.volume,
      refs.draft,
    ]);
  });

  test("getContentMedium takes the configured medium along the lineage", () => {
    expect(getContentMedium(context, refs.text)).toBe("text");
    expect(getContentMedium(context, BASE_NODE_REF.Content)).toBeUndefined();
  });
});

describe("getNodeAttributes", () => {
  test("holds inherited attributes, base node first, without the uuid", () => {
    const names: string[] = getNodeAttributes(context, refs.volume).map(({ attribute }) => attribute.name);

    expect(names[0]).toBe("label");
    expect(names).toContain("title");
    expect(names).not.toContain("uuid");
  });

  test("leaves out the base node's attributes on request", () => {
    const names: string[] = getNodeAttributes(context, refs.letter, true).map(({ attribute }) => attribute.name);

    expect(names).not.toContain("label");
  });
});

describe("value types and cardinality", () => {
  test.for([
    ["title", "String"],
    ["number", "Integer"],
    ["sent", "Date"],
    ["createdAt", "DateTime"],
    ["published", "Boolean"],
    ["keywords", "String"],
  ])("%s is a %s", ([name, valueType]) => {
    expect(getValueType(context, attributeOf(refs.letter, name))).toBe(valueType);
  });

  test("options come from an enum constraint", () => {
    expect(getOptions(context, attributeOf(refs.letter, "status"))).toEqual(["draft", "final"]);
    expect(getOptions(context, attributeOf(refs.letter, "title"))).toBeUndefined();
  });

  test("isList and isRequired read the bounds", () => {
    expect(isList(attributeOf(refs.letter, "keywords"))).toBe(true);
    expect(isList(attributeOf(refs.letter, "title"))).toBe(false);
    expect(isRequired(attributeOf(refs.letter, "title"))).toBe(true);
    expect(isRequired(attributeOf(refs.letter, "number"))).toBe(false);
  });
});

describe("attribute roles", () => {
  test("system attributes come from the config, of node types and of shapes", () => {
    expect(isSystemAttribute(context, attributeOf(refs.volume, "modifiedAt"))).toBe(true);
    expect(isSystemAttribute(context, shapePropertyOf(refs.persName, "editedAt"))).toBe(true);
    expect(isSystemAttribute(context, attributeOf(refs.letter, "title"))).toBe(false);
  });

  test("read-only and system attributes aren't editable by the user", () => {
    expect(isEditable(context, attributeOf(refs.letter, "title"))).toBe(true);
    expect(isEditable(context, attributeOf(refs.letter, "signature"))).toBe(false);
    expect(isEditable(context, attributeOf(refs.letter, "createdAt"))).toBe(false);
  });

  test("base node attributes and the body of a Content are protected, other attributes of the same name aren't", () => {
    expect(isProtectedAttribute(context, attributeOf(refs.letter, "label"))).toBe(true);
    expect(isProtectedAttribute(context, attributeOf(refs.text, "text"))).toBe(true);
    expect(isProtectedAttribute(context, attributeOf(refs.letter, "title"))).toBe(false);
    expect(isProtectedAttribute(context, shapePropertyOf(refs.persName, "key"))).toBe(false);
  });

  test("getSystemAttributeScopes has one list per node type and per shape, a shape's with its family's attributes", () => {
    const scopes: ModelAttribute[][] = getSystemAttributeScopes(context);
    const persNameScope = scopes.find((scope) => scope.some(({ attribute }) => attribute.name === "editedAt"));
    const nodeTypeCount: number = context.config.model.classifiers.filter((classifier) => classifier.kind === "Node").length;

    expect(scopes).toHaveLength(nodeTypeCount + context.config.model.annotations.length);
    expect(persNameScope?.map(({ attribute }) => attribute.name)).toEqual(expect.arrayContaining(["type", "selector", "key"]));
  });
});

describe("refs", () => {
  test("qualify keeps a qualified ref and qualifies a local one", () => {
    const [modelId, localId] = refs.letter.split(":");

    expect(qualify(refs.letter, RAMEN_MODEL.id)).toBe(refs.letter);
    expect(qualify(localId, modelId)).toBe(refs.letter);
  });

  test("attributeRefOf and findAttribute are counterparts", () => {
    const entry: ModelAttribute = attributeOf(refs.letter, "title");
    const owner = context.model.getNode(refs.letter);

    expect(owner && findAttribute({ ...owner, modelId: refs.letter.split(":")[0] }, attributeRefOf(entry))).toEqual(
      entry.attribute,
    );
  });
});

describe("isEmptyValue", () => {
  test.for([
    [null, true],
    [undefined, true],
    ["  ", true],
    [[], true],
    [0, false],
    [false, false],
    ["x", false],
    [[null], false],
  ])("%j is %s", ([value, expected]) => {
    expect(isEmptyValue(value)).toBe(expected);
  });
});

describe("validateValue", () => {
  test("accepts a valid value and a missing optional one", () => {
    expect(validateValue(context, attributeOf(refs.letter, "number"), 3)).toEqual([]);
    expect(validateValue(context, attributeOf(refs.letter, "number"), null)).toEqual([]);
  });

  test("a blank value of a required attribute is missing", () => {
    expect(validateValue(context, attributeOf(refs.letter, "title"), "  ")).not.toEqual([]);
  });

  test.for([
    ["number", "three"],
    ["number", 2.5],
    ["status", "archived"],
    ["sent", "05.03.2024"],
  ])("rejects %s %j", ([name, value]) => {
    expect(validateValue(context, attributeOf(refs.letter, name as string), value)).not.toEqual([]);
  });

  test("validates the properties of an annotation shape", () => {
    expect(validateValue(context, shapePropertyOf(refs.persName, "key"), "pers01")).toEqual([]);
    expect(validateValue(context, shapePropertyOf(refs.persName, "key"), 5)).not.toEqual([]);
  });

  test("an attribute RAMEN core doesn't know on the node is a broken config, not an invalid value", () => {
    const title: ModelAttribute = attributeOf(refs.letter, "title");
    const unknown: ModelAttribute = { ...title, attribute: { ...title.attribute, name: "unknown" } };

    expect(() => validateValue(context, unknown, "x")).toThrow(ConfigInvalidError);
  });
});

describe("collectConfigWarnings", () => {
  test("warns about mappings to shapes no text Content carries, and native types mapped twice", () => {
    const mapped: ModelContext = {
      ...context,
      config: {
        ...context.config,
        editors: {
          text: {
            mappings: [
              { native: "paragraph", shape: refs.textCommentary, name: "commentary" },
              { native: "paragraph", shape: refs.persName, name: "persName" },
              { native: "heading", shape: refs.noteCommentary, name: "commentary" },
            ],
          },
        },
      },
    };

    expect(collectConfigWarnings(mapped)).toEqual([
      expect.stringContaining('native type "paragraph" is mapped twice'),
      expect.stringContaining("isn't carried by a Content type"),
    ]);
  });

  test("has no warnings for the test config", () => {
    expect(collectConfigWarnings(context)).toEqual([]);
  });
});
