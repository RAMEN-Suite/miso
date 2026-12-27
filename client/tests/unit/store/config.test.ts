import { describe, expect, test } from "vitest";
import { testConfig, testShapeRefByType } from "../../fixtures/config";
import type { ContentNode, ModelAnnotationShape } from "../../../src/models/types";
import { type TextEditorShapes, useConfigStore } from "../../../src/store/config";
import { BASE_NODE_REF } from "../../../src/config/ramen";

const configStore = useConfigStore();

configStore.initializeConfig(testConfig);

/** The ref of the test config's Text type, the only classifier with an entry */
const textRef: string = Object.keys(testConfig.config.elements.classifiers)[0];

/** A Content of the given classifier (`null`: unresolved) */
function contentOf(classifierRef: string | null): ContentNode {
  return { nodeLabels: ["Content"], classifierRef, properties: { uuid: "00000000-0000-4000-8000-000000000001", text: "" } };
}

/** The types of the shapes, in their order */
function typesOf(shapes: ModelAnnotationShape[]): string[] {
  return shapes.map((shape) => shape.type);
}

/** The sorted refs of the shapes */
function refsOf(shapes: ModelAnnotationShape[]): string[] {
  return shapes.map((shape) => `${shape.modelId}:${shape.id}`).toSorted();
}

/** The refs of all shapes the editor offers, in the Document tab and the Annotations tab */
function offeredShapeRefs(shapes: TextEditorShapes): string[] {
  return refsOf([...shapes.structure, ...Object.values(shapes.inlineByGroup).flat()]);
}

/**
 * Initializes the store with the test config whose annotation entries have the given groups.
 *
 * @param {Record<string, string>} groupByType - The group of each annotation type.
 */
function initializeWithGroups(groupByType: Record<string, string>): void {
  const annotations = structuredClone(testConfig.config.elements.annotations);

  for (const [type, group] of Object.entries(groupByType)) {
    annotations[testShapeRefByType[type]] = { ...annotations[testShapeRefByType[type]], name: type, group };
  }

  configStore.initializeConfig({
    ...testConfig,
    config: { ...testConfig.config, elements: { ...testConfig.config.elements, annotations } },
  });
}

describe("getTextEditorShapes", () => {
  test("the editor offers the shapes the Content type may carry, in the groups and the filter", () => {
    const shapes: TextEditorShapes = configStore.getTextEditorShapes(textRef);

    expect(offeredShapeRefs(shapes)).toEqual(Object.values(testShapeRefByType).toSorted());
    expect(refsOf(shapes.all)).toEqual(Object.values(testShapeRefByType).toSorted());
  });

  test("the editor offers no shape the Content type can't carry", () => {
    const shapes: TextEditorShapes = configStore.getTextEditorShapes(BASE_NODE_REF.Content);

    expect(offeredShapeRefs(shapes)).toEqual([]);
    expect(shapes.all).toEqual([]);
    expect(shapes.shortcuts).toEqual({});
  });

  test("the editor offers nothing for a Content whose type can't be resolved", () => {
    expect(offeredShapeRefs(configStore.getTextEditorShapes(null))).toEqual([]);
  });
});

describe("getCarriedAnnotationShapes", () => {
  test("a node whose classifier can't be resolved carries none", () => {
    expect(configStore.getCarriedAnnotationShapes(contentOf(null))).toEqual([]);
  });
});

describe("toolbar tabs", () => {
  test("mapped shapes and extent blocks are in the Document tab; without groups, the rest has no group tabs", () => {
    const shapes: TextEditorShapes = configStore.getTextEditorShapes(textRef);

    expect(typesOf(shapes.structure)).toEqual(expect.arrayContaining(["closer", "opener", "p"]));
    expect(Object.keys(shapes.inlineByGroup)).toEqual(["other"]);
    expect(typesOf(shapes.inlineByGroup.other)).toEqual(["add", "del", "metamark"]);
    expect(shapes.hasGroups).toBe(false);
  });

  test("with a group, shapes without one are under other; a group never moves a shape between the tabs", () => {
    initializeWithGroups({ add: "edition", metamark: "structure", opener: "edition" });
    const shapes: TextEditorShapes = configStore.getTextEditorShapes(textRef);

    expect(shapes.hasGroups).toBe(true);
    expect(typesOf(shapes.inlineByGroup.edition)).toEqual(["add"]);
    expect(typesOf(shapes.inlineByGroup.structure)).toEqual(["metamark"]);
    expect(typesOf(shapes.inlineByGroup.other)).toEqual(["del"]);
    expect(typesOf(shapes.structure)).toContain("opener");

    configStore.initializeConfig(testConfig);
  });
});
