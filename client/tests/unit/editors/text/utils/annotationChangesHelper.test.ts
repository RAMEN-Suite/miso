import { getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { beforeAll, describe, expect, test } from "vitest";
import { StandoffConverter, createExtensions } from "../../../../../src/editors/text/src";
import { createAnnotationChangeCollector } from "../../../../../src/editors/text/src/utils/helper/annotationChangesHelper";
import { ApiJson } from "../../../../../src/editors/text/src/models/types";
import { Annotation } from "../../../../../src/models/types";
import { createConfigLookups, type TextConfigLookups } from "../../../../../src/editors/text/src/config/lookups";
import { useConfigStore } from "../../../../../src/store/config";
import { testConfig } from "../../../../fixtures/config";
import { twoParagraphs } from "../../../../fixtures/standoff";

let schema: ReturnType<typeof getSchema>;
let lookups: TextConfigLookups;

// The schema after the config, since the structural nodes only get their `_annotation` attribute for configured shapes
beforeAll(() => {
  useConfigStore().initializeConfig(testConfig);
  schema = getSchema(createExtensions({ getAppearance: () => undefined }));
  lookups = createConfigLookups(useConfigStore().getModelContext());
});

/**
 * Loads a standoff document into an editor state, as the editor does, and collects the annotations a save would send.
 *
 * @param {ApiJson} doc - The standoff document.
 * @returns {Annotation[]} The structural annotations of the save.
 */
function collectStructureElements(doc: ApiJson): Annotation[] {
  const { tipTapJson, annotations, structuralAnnotations } = new StandoffConverter(doc, schema, lookups).getData();
  const state: EditorState = EditorState.create({ schema, doc: schema.nodeFromJSON(tipTapJson) });

  return createAnnotationChangeCollector(state, { annotations, structuralAnnotations }, lookups).collectAnnotationChanges()
    .structureElements;
}

describe("structural annotations", () => {
  test("keep the attributes of the annotation node and drop properties the model doesn't define", () => {
    const doc: ApiJson = structuredClone(twoParagraphs);

    Object.assign(doc.annotations[0].node.properties, { note: "kept", stale: "dropped", text: "Hello", isZeroPoint: true });

    const paragraph: Annotation | undefined = collectStructureElements(doc).find((a) => a.node.properties.uuid === "p-0");

    expect(paragraph?.node.properties).toEqual({
      uuid: "p-0",
      type: "p",
      note: "kept",
      selector: { type: "TextPositionSelector", start: 0, end: 4 },
    });
  });
});
