import { describe, expect, test } from "vitest";
import { RAMEN_ELEMENT, RamenModel, type RamenFile } from "@ramen-suite/core";
import { testConfig } from "../../fixtures/config";
import { checkConfig, parseMisoConfig, type MisoConfig } from "../../../src/schemas/misoConfig.schema";
import {
  editAnnotationEntry,
  pruneGoneEntries,
  refreshNameHints,
  serializeConfig,
  putStyles,
  setContentMedium,
  setSystemAttribute,
  setTextSettings,
  takeStyles,
  toExportConfig,
  withKey,
  type AnnotationEntry,
} from "../../../src/configurator/utils/configUpdate";
import { textAppearanceOf } from "../../../src/utils/helper/appearance";

/** A deep copy of the test config, to change */
function copyOfTestConfig(): MisoConfig {
  return structuredClone(testConfig.config);
}

/** The qualified ref of the test model's shape with the given type */
function shapeRef(config: MisoConfig, type: string): string {
  const shape = config.model.annotations.find((candidate) => candidate.type === type);

  if (!shape) {
    throw new Error(`No shape ${type}`);
  }

  return `${shape.modelId}:${shape.id}`;
}

describe("withKey", () => {
  test("sets a key, removes it for undefined or an empty string, and returns undefined when empty", () => {
    expect(withKey<{ a?: string; b?: string }, "a">({ b: "x" }, "a", "y")).toEqual({ a: "y", b: "x" });
    expect(withKey<{ a?: string; b?: string }, "a">({ a: "y", b: "x" }, "a", "")).toEqual({ b: "x" });
    expect(withKey<{ a?: string }, "a">({ a: "y" }, "a", undefined)).toBeUndefined();
  });
});

describe("toExportConfig", () => {
  test("leaves out entries that hold only their name hint and empty containers", () => {
    const config: MisoConfig = copyOfTestConfig();
    const ref: string = shapeRef(config, "p");

    editAnnotationEntry(config, ref, "p", (entry) => {
      entry.controls = {};
    });

    const exported: MisoConfig = toExportConfig(config);

    expect(exported.elements.annotations[ref]).toBeUndefined();
    expect(exported.elements.annotations[shapeRef(config, "add")]).toEqual(
      testConfig.config.elements.annotations[shapeRef(config, "add")],
    );
  });

  test("writes the top-level keys in a fixed order", () => {
    const config: MisoConfig = copyOfTestConfig();
    config.meta = { description: "Test" };
    config.general.templates = [{}];
    const shuffled = Object.fromEntries(Object.entries(config).reverse()) as MisoConfig;

    expect(Object.keys(toExportConfig(shuffled))).toEqual(["$schema", "id", "meta", "model", "general", "elements", "editors"]);
  });

  test("leaves out empty sections, which read as empty again", () => {
    const config: MisoConfig = copyOfTestConfig();
    config.elements.classifiers = {};
    config.elements.annotations = {};

    const exported = toExportConfig(config) as Partial<MisoConfig>;

    expect(exported.general).toBeUndefined();
    expect(exported.elements).toBeUndefined();
    expect(exported.editors?.text.mappings).toEqual(config.editors.text.mappings);

    // Without the classifier entries the Content medium is missing, a problem of its own; only the sections matter here
    const reparsed = checkConfig(JSON.parse(serializeConfig(config)));

    expect(reparsed.config?.general).toEqual({ templates: [] });
    expect(reparsed.config?.elements).toEqual({ classifiers: {}, annotations: {} });
  });

  test("the export is a valid config with the model unchanged", () => {
    const config: MisoConfig = copyOfTestConfig();

    editAnnotationEntry(config, shapeRef(config, "add"), "add", (entry) => {
      entry.editors = { text: { extent: "range", appearance: { highlight: { kind: "style", color: "#2563eb" } } } };
    });

    const parsed = parseMisoConfig(JSON.parse(serializeConfig(config)));

    expect(parsed.config.model).toEqual(testConfig.config.model);
    expect(textAppearanceOf(parsed.config.elements.annotations[shapeRef(config, "add")]?.editors?.text)?.highlight?.color).toBe("#2563eb");
  });
});

describe("text editor settings", () => {
  test("setTextSettings writes range for styles without an extent, drops empty settings and appearances of blocks", () => {
    const entry: AnnotationEntry = { name: "add" };

    setTextSettings(entry, undefined, { highlight: { kind: "style", color: "red" } });
    expect(entry.editors?.text).toEqual({ extent: "range", appearance: { highlight: { kind: "style", color: "red" } } });

    setTextSettings(entry, "blocks", textAppearanceOf(entry.editors?.text));
    expect(entry.editors?.text).toEqual({ extent: "blocks" });

    setTextSettings(entry, undefined, undefined);
    expect(entry.editors).toBeUndefined();
  });

  test("styles taken out for another extent come back with their variants", () => {
    const entry: AnnotationEntry = { name: "add" };
    const highlight = { kind: "style" as const, color: "red" };

    setTextSettings(entry, "range", {
      highlight,
      variants: [{ property: "a:b", values: { x: { highlight } } }],
    });

    const taken = takeStyles(entry, "highlight");

    setTextSettings(entry, "zeroPoint", textAppearanceOf(entry.editors?.text));
    expect(entry.editors?.text).toEqual({ extent: "zeroPoint" });

    setTextSettings(entry, "range", textAppearanceOf(entry.editors?.text));
    putStyles(entry, "highlight", taken ?? { variants: [] });
    expect(textAppearanceOf(entry.editors?.text)).toEqual({ highlight, variants: [{ property: "a:b", values: { x: { highlight } } }] });
  });
});

describe("setContentMedium", () => {
  /** A config whose model has Content > Text > Transcription > Draft, Transcription and Draft with their own medium */
  function buildMediumConfig() {
    const edition = RamenModel.create("Medium test");
    const text = edition.createNode({ name: "Text", refines: RAMEN_ELEMENT.CONTENT }).element;
    const transcription = edition.createNode({ name: "Transcription", refines: text }).element;
    const draft = edition.createNode({ name: "Draft", refines: transcription }).element;
    const modelId: string = edition.getModel().id;
    const refs = { text: `${modelId}:${text.id}`, transcription: `${modelId}:${transcription.id}`, draft: `${modelId}:${draft.id}` };
    const config: MisoConfig = {
      ...copyOfTestConfig(),
      model: edition.export(),
      elements: {
        classifiers: {
          [refs.transcription]: { name: "Transcription", medium: "text" },
          [refs.draft]: { name: "Draft", medium: "text", appearance: { icon: "pencil" } },
        },
        annotations: {},
      },
    };

    return { config, model: edition, refs };
  }

  test("setting a medium removes the own media of all types refining it, their other settings stay", () => {
    const { config, model, refs } = buildMediumConfig();

    setContentMedium(config, model, refs.text, "Text", "image");

    expect(config.elements.classifiers[refs.text].medium).toBe("image");
    expect(config.elements.classifiers[refs.transcription].medium).toBeUndefined();
    expect(config.elements.classifiers[refs.draft]).toEqual({ name: "Draft", appearance: { icon: "pencil" } });
  });

  test("removing a medium leaves the refining types as they are", () => {
    const { config, model, refs } = buildMediumConfig();

    setContentMedium(config, model, refs.transcription, "Transcription", undefined);

    expect(config.elements.classifiers[refs.transcription].medium).toBeUndefined();
    expect(config.elements.classifiers[refs.draft].medium).toBe("text");
  });
});

describe("setSystemAttribute", () => {
  test("creates the attribute entry with its name hint and removes the mapping again", () => {
    const entry: AnnotationEntry = { name: "persName" };

    setSystemAttribute(entry, "m:a", "seen", "MODIFIED_AT");
    expect(entry.attributes).toEqual({ "m:a": { name: "seen", system: "MODIFIED_AT" } });

    setSystemAttribute(entry, "m:a", "seen", undefined);
    expect(entry.attributes).toEqual({ "m:a": { name: "seen" } });
  });

  test("keeps the attribute's other settings", () => {
    const entry: AnnotationEntry = { name: "persName", attributes: { "m:a": { name: "seen", hidden: true } } };

    setSystemAttribute(entry, "m:a", "seen", "CREATED_AT");
    setSystemAttribute(entry, "m:a", "seen", undefined);
    expect(entry.attributes).toEqual({ "m:a": { name: "seen", hidden: true } });
  });
});

describe("name hints and gone entries", () => {
  test("refreshNameHints takes the names from the model", () => {
    const config: MisoConfig = copyOfTestConfig();
    const ref: string = shapeRef(config, "add");

    config.elements.annotations[ref].name = "outdated";
    config.editors.text.mappings[0].name = "outdated";

    const refreshed: MisoConfig = refreshNameHints(config);

    expect(refreshed.elements.annotations[ref].name).toBe("add");
    expect(refreshed.editors.text.mappings[0].name).not.toBe("outdated");
    expect(config.elements.annotations[ref].name).toBe("outdated");
  });

  test("pruneGoneEntries removes the entries of removed shapes and keeps the others", () => {
    const config: MisoConfig = copyOfTestConfig();
    const removedRef: string = shapeRef(config, "del");
    const model: RamenFile = { ...config.model, annotations: config.model.annotations.filter((shape) => shape.type !== "del") };
    const pruned: MisoConfig = pruneGoneEntries({ ...config, model });

    expect(pruned.elements.annotations[removedRef]).toBeUndefined();
    expect(pruned.elements.annotations[shapeRef(config, "add")]).toBeDefined();
  });
});

describe("optional sections", () => {
  test("a config with only $schema, id and model parses with empty sections", () => {
    const { $schema, id, model } = copyOfTestConfig();
    const result = checkConfig({ $schema, id, model });

    expect(result.config?.general).toEqual({ templates: [] });
    expect(result.config?.elements).toEqual({ classifiers: {}, annotations: {} });
    expect(result.config?.editors).toEqual({ text: { mappings: [] } });
    // What the model needs is a check: its text Contents need the native mappings
    expect(result.findings.some((finding) => finding.path === "editors.text.mappings")).toBe(true);
  });
});
