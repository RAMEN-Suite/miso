import { describe, expect, test } from "vitest";
import { testConfig, testShapeRefByType } from "../../fixtures/config";
import type { ContentNode, ModelAnnotationShape } from "../../../src/models/types";
import { useConfigStore } from "../../../src/store/config";
import { useFilterStore } from "../../../src/store/filter";
import { BASE_NODE_REF } from "../../../src/config/ramen";

const configStore = useConfigStore();
const { allOptions } = useFilterStore();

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

/** The refs of all shapes the editor offers, in the Document tab and the Annotations tab */
function offeredShapeRefs(): string[] {
  return [...configStore.structureShapes.value, ...Object.values(configStore.annotationShapesByGroup.value).flat()]
    .map((shape) => `${shape.modelId}:${shape.id}`)
    .toSorted();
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

describe("setEditorContentType", () => {
  test("the editor offers the shapes the opened text's Content type may carry, in the groups and the filter", () => {
    configStore.setEditorContentType(contentOf(textRef));

    expect(offeredShapeRefs()).toEqual(Object.values(testShapeRefByType).toSorted());
    expect(allOptions.value.toSorted()).toEqual(Object.values(testShapeRefByType).toSorted());
  });

  test("the editor offers no shape the Content type can't carry", () => {
    configStore.setEditorContentType(contentOf(BASE_NODE_REF.Content));

    expect(offeredShapeRefs()).toEqual([]);
    expect(allOptions.value).toEqual([]);
    expect(configStore.getAnnotationShortcuts()).toEqual({});
  });

  test("the editor offers nothing for a text whose Content type can't be resolved", () => {
    configStore.setEditorContentType(contentOf(null));

    expect(offeredShapeRefs()).toEqual([]);
  });
});

describe("getCarriedAnnotationShapes", () => {
  test("a node whose classifier can't be resolved carries none", () => {
    expect(configStore.getCarriedAnnotationShapes(contentOf(null))).toEqual([]);
  });
});

describe("toolbar tabs", () => {
  test("mapped shapes and extent blocks are in the Document tab; without groups, the rest has no group tabs", () => {
    configStore.setEditorContentType(contentOf(textRef));

    expect(typesOf(configStore.structureShapes.value)).toEqual(expect.arrayContaining(["closer", "opener", "p"]));
    expect(Object.keys(configStore.annotationShapesByGroup.value)).toEqual(["other"]);
    expect(typesOf(configStore.annotationShapesByGroup.value.other)).toEqual(["add", "del", "metamark"]);
    expect(configStore.hasAnnotationGroups.value).toBe(false);
  });

  test("with a group, shapes without one are under other; a group never moves a shape between the tabs", () => {
    initializeWithGroups({ add: "edition", metamark: "structure", opener: "edition" });
    configStore.setEditorContentType(contentOf(textRef));

    expect(configStore.hasAnnotationGroups.value).toBe(true);
    expect(typesOf(configStore.annotationShapesByGroup.value.edition)).toEqual(["add"]);
    expect(typesOf(configStore.annotationShapesByGroup.value.structure)).toEqual(["metamark"]);
    expect(typesOf(configStore.annotationShapesByGroup.value.other)).toEqual(["del"]);
    expect(typesOf(configStore.structureShapes.value)).toContain("opener");

    configStore.initializeConfig(testConfig);
  });
});
