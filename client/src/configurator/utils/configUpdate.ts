import type { RamenFile, RamenModel } from "@ramen-suite/core";
import {
  findAttribute,
  shapeRefOf,
  textAppearanceOf,
  type AnnotationExtent,
  type AppearanceOverride,
  type AppearanceVariant,
  type AttributeOwner,
  type ContentMedium,
  type MisoConfig,
  type SystemAttribute,
  type TextAnnotationAppearance,
  type TextEditorSettings,
} from "../external";

/**
 * Changes of the config as the configurator makes them: entries created on the first edit, name hints from the model,
 * entries of removed elements dropped, and the export form.
 *
 * @packageDocumentation
 */

/** An entry of `elements.classifiers` */
export type ClassifierEntry = MisoConfig["elements"]["classifiers"][string];

/** An entry of `elements.annotations` */
export type AnnotationEntry = MisoConfig["elements"]["annotations"][string];

/** The top-level keys of the config, in the order of the export */
const CONFIG_KEY_ORDER = ["$schema", "id", "meta", "model", "general", "elements", "editors"] as const;

/** Optional containers of an entry that are left out of the export when empty */
const ENTRY_CONTAINERS = ["controls", "appearance", "editors", "attributes"] as const;

/**
 * Returns a copy of `object` with `key` set to `value`, or without `key` if `value` is `undefined` or an empty string.
 *
 * @param {T | undefined} object - The object, `undefined` if there is none yet.
 * @param {K} key - The key.
 * @param {T[K] | undefined} value - The new value.
 * @returns {T | undefined} The copy, `undefined` if it has no keys left.
 */
export function withKey<T extends object, K extends keyof T>(
  object: T | undefined,
  key: K,
  value: T[K] | undefined,
): T | undefined {
  const copy: Partial<T> = { ...object };

  if (value === undefined || value === "") {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- Removing the key is the point of this function
    delete copy[key];
  } else {
    copy[key] = value;
  }

  return Object.keys(copy).length > 0 ? (copy as T) : undefined;
}

/**
 * Changes the entry of a node classifier, which is created (with its name hint) if there is none. Changes the config
 * in place.
 *
 * @param {MisoConfig} config - The config.
 * @param {string} ref - Qualified ref of the classifier.
 * @param {string} name - Its name in the model, the hint of a new entry.
 * @param {(entry: ClassifierEntry) => void} change - Changes the entry in place.
 */
export function editClassifierEntry(
  config: MisoConfig,
  ref: string,
  name: string,
  change: (entry: ClassifierEntry) => void,
): void {
  config.elements.classifiers[ref] ??= { name };
  change(config.elements.classifiers[ref]);
}

/**
 * Sets the own medium of a Content type (see {@linkcode editClassifierEntry}). Setting one also removes the own media of
 * the types refining it, which then inherit the new one: a medium is forwarded down the refinement chain unchanged, so
 * their own one could only repeat the old medium or conflict with the new one. Changes the config in place.
 *
 * @param {MisoConfig} config - The config.
 * @param {RamenModel} model - Its model, for the refinement chains.
 * @param {string} ref - Qualified ref of the Content type.
 * @param {string} name - Its name in the model, the hint of a new entry.
 * @param {ContentMedium | undefined} medium - The medium, `undefined` to remove the own one.
 */
export function setContentMedium(
  config: MisoConfig,
  model: RamenModel,
  ref: string,
  name: string,
  medium: ContentMedium | undefined,
): void {
  editClassifierEntry(config, ref, name, (entry) => {
    entry.medium = medium;
  });

  if (!medium) {
    return;
  }

  for (const [entryRef, entry] of Object.entries(config.elements.classifiers)) {
    const isRefinement: boolean = model
      .getNodeLineage(entryRef)
      .slice(0, -1)
      .some((item) => `${item.modelId}:${item.nodeId}` === ref);

    if (isRefinement) {
      delete entry.medium;
    }
  }
}

/**
 * Changes the entry of an annotation shape, which is created (with its name hint) if there is none. Changes the config
 * in place.
 *
 * @param {MisoConfig} config - The config.
 * @param {string} ref - Qualified ref of the shape.
 * @param {string} name - Its `type` in the model, the hint of a new entry.
 * @param {(entry: AnnotationEntry) => void} change - Changes the entry in place.
 */
export function editAnnotationEntry(
  config: MisoConfig,
  ref: string,
  name: string,
  change: (entry: AnnotationEntry) => void,
): void {
  config.elements.annotations[ref] ??= { name };
  change(config.elements.annotations[ref]);
}

/**
 * Maps an attribute of an entry's element to a system attribute, or removes the mapping. The attribute's entry is created
 * (with its name hint) if there is none; one left with only the hint is dropped on export. Changes the entry in place.
 *
 * @param {ClassifierEntry | AnnotationEntry} entry - The entry of the element declaring the attribute.
 * @param {string} attributeRef - Qualified ref of the attribute.
 * @param {string} name - Its name in the model, the hint of a new attribute entry.
 * @param {SystemAttribute | undefined} system - The system attribute, `undefined` to remove the mapping.
 */
export function setSystemAttribute(
  entry: ClassifierEntry | AnnotationEntry,
  attributeRef: string,
  name: string,
  system: SystemAttribute | undefined,
): void {
  entry.attributes ??= {};
  entry.attributes[attributeRef] = withKey(entry.attributes[attributeRef] ?? { name }, "system", system) ?? { name };
}

/** The kinds of styles of an appearance: highlights for range annotations, markers for zero points */
export type StyleKind = "highlight" | "marker";

/** The styles of one kind taken out of an entry: the type's own and each variant value's */
export interface TakenStyles {
  own?: NonNullable<AppearanceOverride[StyleKind]>;
  variants: { property: string; value: string; style: NonNullable<AppearanceOverride[StyleKind]> }[];
}

/**
 * The kinds of styles that apply to an extent.
 *
 * @param {AnnotationExtent} extent - The extent.
 * @returns {StyleKind[]} `highlight` for range, `marker` for zeroPoint, none for blocks (shown as tags and lines).
 */
export function styleKindsOf(extent: AnnotationExtent): StyleKind[] {
  if (extent === "range") {
    return ["highlight"];
  } else if (extent === "zeroPoint") {
    return ["marker"];
  }

  return [];
}

/**
 * Sets the text editor settings of an entry, in place. Without an extent and appearance, `editors.text` is removed (the
 * default is `range`); with an appearance but no extent, `range` is written, since the extent decides which styles
 * apply. `blocks` has no appearance, so the given one is dropped. Empty variant lists are left out.
 *
 * @param {AnnotationEntry} entry - The entry, changed in place.
 * @param {AnnotationExtent | undefined} extent - The extent, `undefined` for the default.
 * @param {TextAnnotationAppearance | undefined} appearance - The appearance; empty ones are left out.
 */
export function setTextSettings(
  entry: AnnotationEntry,
  extent: AnnotationExtent | undefined,
  appearance: TextAnnotationAppearance | undefined,
): void {
  const compact: TextAnnotationAppearance | undefined =
    appearance?.variants?.length === 0 ? withKey(appearance, "variants", undefined) : appearance;
  const styles: TextAnnotationAppearance | undefined =
    compact && Object.values(compact).some((value) => value !== undefined) ? compact : undefined;
  let settings: TextEditorSettings | undefined;

  if (extent === "blocks") {
    settings = { extent };
  } else if (extent === "zeroPoint") {
    settings = { extent, appearance: styles };
  } else if (extent === "range" || styles) {
    settings = { extent: "range", appearance: styles };
  }

  entry.editors = withKey(entry.editors, "text", settings);
}

/**
 * Sets the text appearance of an entry, in place, keeping its extent.
 *
 * @param {AnnotationEntry} entry - The entry, changed in place.
 * @param {TextAnnotationAppearance | undefined} appearance - The appearance.
 */
export function setTextAppearance(entry: AnnotationEntry, appearance: TextAnnotationAppearance | undefined): void {
  setTextSettings(entry, entry.editors?.text?.extent, appearance);
}

/**
 * Takes the text styles of a kind out of an entry, in place. Variant values left without override and variants left
 * without values are removed.
 *
 * @param {AnnotationEntry} entry - The entry, changed in place.
 * @param {StyleKind} kind - The kind.
 * @returns {TakenStyles | undefined} The styles, `undefined` if the entry has none of that kind.
 */
export function takeStyles(entry: AnnotationEntry, kind: StyleKind): TakenStyles | undefined {
  const appearance: TextAnnotationAppearance | undefined = textAppearanceOf(entry.editors?.text);

  if (!appearance || !hasStyles(appearance, kind)) {
    return undefined;
  }

  const taken: TakenStyles = { own: appearance[kind], variants: [] };
  const variants: AppearanceVariant[] = (appearance.variants ?? []).flatMap((variant) => {
    const values: Record<string, AppearanceOverride> = {};

    for (const [value, override] of Object.entries(variant.values)) {
      const style = override[kind];
      const rest: AppearanceOverride | undefined = withKey(override, kind, undefined);

      if (style) {
        taken.variants.push({ property: variant.property, value, style });
      }

      if (rest || !style) {
        values[value] = rest ?? override;
      }
    }

    return Object.keys(values).length > 0 ? [{ ...variant, values }] : [];
  });

  setTextAppearance(entry, withKey(withKey(appearance, kind, undefined), "variants", variants.length > 0 ? variants : undefined));

  return taken;
}

/**
 * Puts text styles taken with {@linkcode takeStyles} back into an entry, in place. Styles the entry has meanwhile are
 * kept.
 *
 * @param {AnnotationEntry} entry - The entry, changed in place.
 * @param {StyleKind} kind - The kind.
 * @param {TakenStyles} taken - The styles.
 */
export function putStyles(entry: AnnotationEntry, kind: StyleKind, taken: TakenStyles): void {
  const appearance: TextAnnotationAppearance = { ...textAppearanceOf(entry.editors?.text) };

  if (taken.own && appearance[kind] === undefined) {
    (appearance as Record<StyleKind, unknown>)[kind] = taken.own;
  }

  const variants: AppearanceVariant[] = (appearance.variants ?? []).map((variant) => ({
    ...variant,
    values: { ...variant.values },
  }));

  for (const { property, value, style } of taken.variants) {
    let variant: AppearanceVariant | undefined = variants.find((candidate) => candidate.property === property);

    if (!variant) {
      variant = { property, values: {} };
      variants.push(variant);
    }

    if (variant.values[value]?.[kind] === undefined) {
      variant.values[value] = { ...variant.values[value], [kind]: style };
    }
  }

  appearance.variants = variants.length > 0 ? variants : undefined;
  setTextAppearance(entry, appearance);
}

/**
 * Returns the config with another model. The settings are kept as they are; the checks show what doesn't fit.
 *
 * @param {MisoConfig} config - The config.
 * @param {RamenFile} model - The new model (a RamenFile, e.g. a new Nori export).
 * @returns {MisoConfig} The config with the new model.
 */
export function withModel(config: MisoConfig, model: RamenFile): MisoConfig {
  return { ...config, model };
}

/**
 * Returns a copy of the config with the name hints of all entries (attribute entries included) and mappings set from
 * the model. Entries of elements the model doesn't have are left as they are.
 *
 * @param {MisoConfig} config - The config.
 * @returns {MisoConfig} The copy.
 */
export function refreshNameHints(config: MisoConfig): MisoConfig {
  const copy: MisoConfig = copyConfig(config);
  const owners: Map<string, { name: string; owner: AttributeOwner }> = ownersByRef(copy.model);

  for (const entries of [copy.elements.classifiers, copy.elements.annotations]) {
    for (const [ref, entry] of Object.entries(entries)) {
      const element = owners.get(ref);

      if (!element) {
        continue;
      }

      entry.name = element.name;

      for (const [attributeRef, attributeEntry] of Object.entries<{ name: string }>(entry.attributes ?? {})) {
        attributeEntry.name = findAttribute(element.owner, attributeRef)?.name ?? attributeEntry.name;
      }
    }
  }

  for (const mapping of copy.editors.text.mappings) {
    mapping.name = owners.get(mapping.shape)?.name ?? mapping.name;
  }

  return copy;
}

/**
 * Returns a copy of the config without the entries of elements the model doesn't have, and without attribute entries of
 * attributes their element doesn't declare. Mappings are kept: a mapping to a removed shape is a problem that needs a
 * decision.
 *
 * @param {MisoConfig} config - The config.
 * @returns {MisoConfig} The copy.
 */
export function pruneGoneEntries(config: MisoConfig): MisoConfig {
  const copy: MisoConfig = copyConfig(config);
  const owners: Map<string, { name: string; owner: AttributeOwner }> = ownersByRef(copy.model);

  for (const entries of [copy.elements.classifiers, copy.elements.annotations] as Record<
    string,
    ClassifierEntry | AnnotationEntry
  >[]) {
    for (const [ref, entry] of Object.entries(entries)) {
      const element = owners.get(ref);

      if (!element) {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- The entries are a record keyed by ref
        delete entries[ref];
        continue;
      }

      for (const attributeRef of Object.keys(entry.attributes ?? {})) {
        if (!findAttribute(element.owner, attributeRef)) {
          delete entry.attributes?.[attributeRef];
        }
      }
    }
  }

  return copy;
}

/**
 * The config as it is exported: name hints from the model, empty containers, entries that hold only their name hint and
 * empty sections (they are the default) left out, and the top-level keys in a fixed order.
 *
 * @param {MisoConfig} config - The config.
 * @returns {MisoConfig} The export form, a copy.
 */
export function toExportConfig(config: MisoConfig): MisoConfig {
  const copy: MisoConfig = refreshNameHints(config);

  for (const entries of [copy.elements.classifiers, copy.elements.annotations] as Record<
    string,
    ClassifierEntry | AnnotationEntry
  >[]) {
    for (const [ref, entry] of Object.entries(entries)) {
      compactEntry(entry);

      if (Object.keys(entry).every((key) => key === "name")) {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- The entries are a record keyed by ref
        delete entries[ref];
      }
    }
  }

  compactSections(copy);

  return Object.fromEntries(
    CONFIG_KEY_ORDER.filter((key) => copy[key] !== undefined).map((key) => [key, copy[key]]),
  ) as MisoConfig;
}

/**
 * The config as JSON text, as it is exported (see {@linkcode toExportConfig}).
 *
 * @param {MisoConfig} config - The config.
 * @returns {string} The JSON, indented with two spaces, with a final newline.
 */
export function serializeConfig(config: MisoConfig): string {
  return `${JSON.stringify(toExportConfig(config), null, 2)}\n`;
}

/** Leaves out empty containers and attribute entries that hold only their name hint */
function compactEntry(entry: ClassifierEntry | AnnotationEntry): void {
  const record = entry as Record<string, unknown>;

  for (const [attributeRef, attributeEntry] of Object.entries(entry.attributes ?? {})) {
    if (Object.keys(attributeEntry).every((key) => key === "name")) {
      delete entry.attributes?.[attributeRef];
    }
  }

  for (const key of ENTRY_CONTAINERS) {
    const value: unknown = record[key];

    if (value !== null && typeof value === "object" && Object.keys(value).length === 0) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- The key is one of the fixed ENTRY_CONTAINERS
      delete record[key];
    }
  }
}

/** Leaves out the sections that are empty, innermost first, since a missing section reads as empty */
function compactSections(config: MisoConfig): void {
  const record = config as unknown as Record<string, Record<string, unknown>>;

  deleteIfEmpty(config.general, "templates");
  deleteIfEmpty(config.elements, "classifiers");
  deleteIfEmpty(config.elements, "annotations");
  deleteIfEmpty(config.editors.text, "mappings");
  deleteIfEmpty(config.editors, "text");

  for (const key of ["general", "elements", "editors"]) {
    deleteIfEmpty(record, key);
  }
}

/** A deep copy, without `undefined` values (as in the JSON) */
function copyConfig(config: MisoConfig): MisoConfig {
  return JSON.parse(JSON.stringify(config)) as MisoConfig;
}

/** Deletes `key` from `container` if its value is an empty array or object */
function deleteIfEmpty(container: object, key: string): void {
  const record = container as Record<string, unknown>;
  const value: unknown = record[key];
  const isEmpty: boolean = Array.isArray(value)
    ? value.length === 0
    : value !== null && typeof value === "object" && Object.keys(value).length === 0;

  if (isEmpty) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- Only called with the fixed section keys
    delete record[key];
  }
}

/**
 * Whether a text appearance has styles of a kind (its own or in a variant).
 *
 * @param {TextAnnotationAppearance} appearance - The appearance.
 * @param {StyleKind} kind - The kind.
 * @returns {boolean} `true` if there is at least one.
 */
function hasStyles(appearance: TextAnnotationAppearance, kind: StyleKind): boolean {
  return (
    appearance[kind] !== undefined ||
    (appearance.variants ?? []).some((variant) => Object.values(variant.values).some((override) => override[kind] !== undefined))
  );
}

/** Node classifiers (name) and annotation shapes (`type`) of a model, by qualified ref */
function ownersByRef(model: RamenFile): Map<string, { name: string; owner: AttributeOwner }> {
  const owners = new Map<string, { name: string; owner: AttributeOwner }>();

  for (const classifier of model.classifiers) {
    if (classifier.kind === "Node") {
      owners.set(`${classifier.modelId}:${classifier.id}`, { name: classifier.name, owner: classifier });
    }
  }

  for (const shape of model.annotations) {
    owners.set(shapeRefOf(shape), { name: shape.type, owner: shape });
  }

  return owners;
}
