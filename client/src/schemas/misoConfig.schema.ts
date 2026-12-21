import { z } from "zod";
import { Attribute, Constraint, RamenModel, RamenFile } from "@ramen-suite/core";
import { getNativeTypeConfig, NATIVE_TYPES } from "../editors/text/src/config/constants";
import { NativeTypeConfig, SpecialCharacterGroupConfig } from "../editors/text/src/models/types";
import { annotationEntrySchema, checkNativeAttributes, classifierEntrySchema, nativeTypeSchema } from "./configBlocks.schema";
import type {
  AttributeOwner,
  ContentMedium,
  ContentTypeConfig,
  ModelAnnotationShape,
  ModelAttribute,
  ModelContext,
} from "../models/types";
import { BASE_NODE_REF } from "../config/ramen";
import ConfigValidationError from "../errors/configValidation.error";
import {
  attributeRefOf,
  createModelContext,
  findAttribute,
  findShape,
  getAttributeConfig,
  getNodeConfig,
  getRefinements,
  getShapesForNode,
  getSystemAttributeScopes,
  getValueType,
  isList,
  isProtectedAttribute,
  isRequired,
  shapeRefOf,
} from "../utils/helper/modelHelper";
import { SYSTEM_ATTRIBUTE_TYPES, type SystemAttribute } from "../config/systemAttributes";
import type { AttributeValueType } from "../config/ramen";

// Schema of the config file: `$schema`, `id`, `meta`, the raw model, and the app's settings (`general`, `elements`,
// `editors`). The model is validated and read by RAMEN core, so it is typed with RAMEN core's `RamenFile` and never
// changed. The settings refer to model elements by qualified ref (`<modelId>:<id>`, attributes included); the refs are
// checked against the model in `parseMisoConfig`. Only `$schema`, `id` and `model` are required: a missing section
// parses as "nothing configured" (`prefault`, so nested defaults apply too), so a new optional key never forces
// existing configs to change. What a model needs (e.g. the native mappings) is a check, not a required key.

const mappingSchema = z
  .strictObject({
    /** The editor's native type */
    native: nativeTypeSchema,
    /** Qualified ref (`<modelId>:<id>`) of the annotation shape that implements it */
    shape: z.string(),
    /** Name of the annotation shape. A hint for readers, the ref decides. */
    name: z.string(),
    /**
     * Native attribute -> attribute ref (`<modelId>:<attributeId>`) of the shape property that holds it. The native
     * side is a name, since it's the editor's own vocabulary.
     */
    attributes: z.record(z.string(), z.string()).optional(),
  })
  .superRefine((mapping, ctx) => checkNativeAttributes(mapping.native, mapping.attributes, ctx));

const specialCharacterGroupConfigSchema: z.ZodType<SpecialCharacterGroupConfig> = z.union([
  z.string().min(1),
  z.strictObject({
    id: z.string().min(1),
    /** Optional for a group that is merged into an existing one, which keeps its label then */
    label: z.string().min(1).optional(),
    characters: z.array(z.strictObject({ character: z.string().min(1), name: z.string() })),
  }),
]);

/** Settings only the text editor reads */
const textEditorConfigSchema = z.strictObject({
  /** The editor's native types and the annotation shapes that implement them. Defaults to none. */
  mappings: z.array(mappingSchema).prefault([]),
  /**
   * The groups of the special characters picker, in the picker's order: ids of built-in groups and groups of the
   * project's own (see `SpecialCharacterGroupConfig`). Without it, all built-in groups are offered.
   */
  specialCharacters: z.array(specialCharacterGroupConfigSchema).optional(),
});

/** How model elements are shown and edited, by section of element kind and keyed by qualified ref */
const elementsSchema = z.strictObject({
  /** Settings of node classifiers (RAMEN base nodes included). Defaults to none. */
  classifiers: z.record(z.string(), classifierEntrySchema).prefault({}),
  /** Settings of annotation shapes. Defaults to none. */
  annotations: z.record(z.string(), annotationEntrySchema).prefault({}),
});

/** URL of the config format, with its version, e.g. `https://ramen-schema.org/miso/1.0.0/config.schema.json` */
const CONFIG_SCHEMA_URL_PATTERN: RegExp = /^https:\/\/ramen-schema\.org\/miso\/\d+\.\d+\.\d+\/config\.schema\.json$/;

/**
 * URL of the current version of the config format, for new configs. A new optional key raises the minor version, a
 * renamed or removed key the major version.
 */
export const CONFIG_SCHEMA_URL = "https://ramen-schema.org/miso/1.0.0/config.schema.json" as const;

const misoConfigSchema = z.strictObject({
  /** The config format and its version */
  $schema: z.string().regex(CONFIG_SCHEMA_URL_PATTERN, "Not a Miso config schema URL"),
  /** Identity of the config, kept across regenerations */
  id: z.string().min(1),
  /** About the config itself. The project's name and description are in the model's `project`. */
  meta: z
    .strictObject({
      /** What this editor configuration is for */
      description: z.string().optional(),
    })
    .optional(),
  /** The raw model, never changed by the app. Validated by RAMEN core in `parseMisoConfig`. */
  model: z.custom<RamenFile>((value) => typeof value === "object" && value !== null, "The model must be an object"),
  /** Settings that concern the whole app, not a single editor */
  general: z
    .strictObject({
      /** Subgraph templates (currently always empty). Defaults to none. */
      templates: z.array(z.unknown()).prefault([]),
    })
    .prefault({}),
  elements: elementsSchema.prefault({}),
  /** Settings of the Content editors, one section per editor */
  editors: z
    .strictObject({
      text: textEditorConfigSchema.prefault({}),
    })
    .prefault({}),
});

/** The config: the raw RAMEN model and the app's settings of its elements, keyed by ref */
export type MisoConfig = z.infer<typeof misoConfigSchema>;

/** The `elements` of the config: element settings by section and qualified ref */
export type ConfigElements = z.infer<typeof elementsSchema>;

/** An entry of `editors.text.mappings`: a native editor type and the annotation shape that implements it */
export type ConfigMapping = z.infer<typeof mappingSchema>;

/** A validated config together with its imported model */
export interface ParsedMisoConfig {
  config: MisoConfig;
  /** The model of the config, imported (and thereby validated) by RAMEN core */
  model: RamenModel;
  /** Problems that don't stop the app, e.g. entries of removed elements (ignored) or outdated `name` hints */
  warnings: string[];
}

/**
 * Something a config check found: a `problem` makes the config unusable, a `warning` doesn't.
 * Mirrored in `server/src/models/types.ts`; keep them in sync.
 */
export interface ConfigFinding {
  severity: "problem" | "warning";
  /** Where in the config, e.g. `elements.annotations["<ref>"] ("name")`; empty for the format and the model as a whole */
  path: string;
  message: string;
  /** Qualified ref of the model element the finding concerns (an entry's element, a mapping's shape) */
  ref?: string;
  /** Attribute ref, for findings on an attribute entry */
  attributeRef?: string;
}

/** The result of {@linkcode checkConfig}: the config and its model, if the format and the model are valid */
export interface ConfigCheckResult {
  config?: MisoConfig;
  model?: RamenModel;
  findings: ConfigFinding[];
}

/**
 * A finding as one line of text.
 *
 * @param {ConfigFinding} finding - The finding.
 * @returns {string} `<path>: <message>`, or the message alone if there is no path.
 */
export function formatFinding(finding: ConfigFinding): string {
  if (finding.path) {
    return `${finding.path}: ${finding.message}`;
  } else {
    return finding.message;
  }
}

/**
 * Checks the refs of `elements` against the model. Mirrored in `server/src/schemas/configBlocks.schema.ts`.
 * - A ref of an element of another kind than its section is a problem, a ref that the model doesn't have
 *   is a warning, and the entry is ignored.
 * - Attribute refs must be declared on the entry's element; any other attribute ref (removed from the model, or of
 *   another element) is a warning, and the entry is ignored.
 * - `name` hints that differ from the model are warnings, the model wins.
 *
 * @param {RamenFile} model - The raw model.
 * @param {ConfigElements} elements - The element settings.
 * @returns {ConfigFinding[]} The problems and warnings, each with the entry it belongs to.
 */
function checkElements(model: RamenFile, elements: ConfigElements): ConfigFinding[] {
  const findings: ConfigFinding[] = [];
  const kindByRef = new Map<string, string>([
    ...model.classifiers.map((classifier): [string, string] => [`${classifier.modelId}:${classifier.id}`, classifier.kind]),
    ...model.annotations.map((shape): [string, string] => [`${shape.modelId}:${shape.id}`, "annotation shape"]),
    ...model.relations.map((relation): [string, string] => [`${relation.modelId}:${relation.id}`, "Relation"]),
  ]);
  const nodesByRef = new Map<string, { name: string; owner: AttributeOwner }>(
    model.classifiers.flatMap((classifier) =>
      classifier.kind === "Node"
        ? [[`${classifier.modelId}:${classifier.id}`, { name: classifier.name, owner: classifier }]]
        : [],
    ),
  );
  const shapesByRef = new Map<string, { name: string; owner: AttributeOwner }>(
    model.annotations.map((shape) => [`${shape.modelId}:${shape.id}`, { name: shape.type, owner: shape }]),
  );

  function checkEntry(
    section: string,
    ref: string,
    entry: { name: string; attributes?: Record<string, { name: string }> },
    modelElements: Map<string, { name: string; owner: AttributeOwner }>,
    expectedKind: string,
  ): void {
    const path: string = `elements.${section}["${ref}"] ("${entry.name}")`;
    const modelElement: { name: string; owner: AttributeOwner } | undefined = modelElements.get(ref);

    if (!modelElement) {
      const kind: string | undefined = kindByRef.get(ref);

      if (kind) {
        findings.push({ severity: "problem", path, ref, message: `is a ${kind}, not a ${expectedKind}` });
      } else {
        findings.push({ severity: "warning", path, ref, message: "no such element in the model, the entry is ignored" });
      }

      return;
    }

    if (entry.name !== modelElement.name) {
      findings.push({
        severity: "warning",
        path,
        ref,
        message: `name hint "${entry.name}" differs from the model's "${modelElement.name}", the model wins`,
      });
    }

    for (const [attributeRef, attributeEntry] of Object.entries(entry.attributes ?? {})) {
      const attributePath: string = `${path}.attributes["${attributeRef}"] ("${attributeEntry.name}")`;
      const attribute: Attribute | undefined = findAttribute(modelElement.owner, attributeRef);

      if (!attribute) {
        findings.push({
          severity: "warning",
          path: attributePath,
          ref,
          attributeRef,
          message: "the element declares no such attribute, the entry is ignored",
        });
      } else if (attributeEntry.name !== attribute.name) {
        findings.push({
          severity: "warning",
          path: attributePath,
          ref,
          attributeRef,
          message: `name hint "${attributeEntry.name}" differs from the model's "${attribute.name}", the model wins`,
        });
      }
    }
  }

  for (const [ref, entry] of Object.entries(elements.classifiers)) {
    checkEntry("classifiers", ref, entry, nodesByRef, "node classifier");
  }

  for (const [ref, entry] of Object.entries(elements.annotations)) {
    checkEntry("annotations", ref, entry, shapesByRef, "annotation shape");
  }

  return findings;
}

/**
 * Checks the entries of `editors.text.mappings` against the model: every native type must be mapped, the annotation
 * shape must exist (its name hint only warns), the mapped attribute refs must be properties of that shape, and the shape must not override the
 * editor's built-in attributes: each one must be a property of the shape (the mapped one, otherwise the one with the
 * built-in name) with the built-in type, cardinality and constraints. Shapes may add properties of their own.
 *
 * @param {RamenFile} model - The raw model.
 * @param {ConfigMapping[]} mappings - The native mappings.
 * @returns {ConfigFinding[]} The problems and warnings, each with the mapping, shape or attribute it belongs to.
 */
function checkMappings(model: RamenFile, mappings: ConfigMapping[]): ConfigFinding[] {
  const findings: ConfigFinding[] = [];
  const constraintsKey = (constraints: Pick<Constraint, "language" | "expression">[] | undefined): string =>
    (constraints ?? [])
      .map((constraint) => `${constraint.language}:${JSON.stringify(constraint.expression)}`)
      .sort()
      .join("|");

  mappings.forEach((mapping, index) => {
    const path: string = `editors.text.mappings[${index}] (${mapping.native})`;
    const shape = model.annotations.find((candidate) => shapeRefOf(candidate) === mapping.shape);
    const nativeConfig: NativeTypeConfig = getNativeTypeConfig(mapping.native);
    const ref: string = mapping.shape;
    const problem = (findingPath: string, message: string, attributeRef?: string): void => {
      findings.push({ severity: "problem", path: findingPath, message, ref, attributeRef });
    };

    if (!shape) {
      problem(path, `the annotation shape "${mapping.shape}" doesn't exist in the model`);
      return;
    }

    if (mapping.name !== shape.type) {
      findings.push({
        severity: "warning",
        path,
        ref,
        message: `name hint "${mapping.name}" differs from the model's "${shape.type}", the model wins`,
      });
    }

    const mappedNames: Record<string, string> = {};

    for (const [nativeAttribute, attributeRef] of Object.entries(mapping.attributes ?? {})) {
      const property: Attribute | undefined = findAttribute(shape, attributeRef);

      if (property) {
        mappedNames[nativeAttribute] = property.name;
      } else {
        problem(
          `${path}.attributes.${nativeAttribute}`,
          `"${attributeRef}" is no attribute of the annotation shape "${shape.type}"`,
          attributeRef,
        );
      }
    }

    for (const builtinAttribute of nativeConfig.attributes) {
      const name: string = mappedNames[builtinAttribute.name] ?? builtinAttribute.name;
      const property: Attribute | undefined = shape.properties.find((candidate) => candidate.name === name);
      const label: string = `Annotation shape "${shape.type}" (${mapping.shape}).${name}, built-in attribute "${builtinAttribute.name}" of "${mapping.native}"`;
      const attributeRef: string | undefined = property ? `${shape.modelId}:${property.id}` : undefined;

      if (!property) {
        problem(label, "missing, the editor sets it");
      } else {
        if (property.typeId !== builtinAttribute.typeId) {
          problem(label, `type "${property.typeId}" overrides the built-in "${builtinAttribute.typeId}"`, attributeRef);
        }

        if (
          property.bounds.lowerBound !== builtinAttribute.bounds.lowerBound ||
          property.bounds.upperBound !== builtinAttribute.bounds.upperBound
        ) {
          problem(
            label,
            `bounds ${property.bounds.lowerBound}..${property.bounds.upperBound} override the built-in ${builtinAttribute.bounds.lowerBound}..${builtinAttribute.bounds.upperBound}`,
            attributeRef,
          );
        }

        if (constraintsKey(property.constraints) !== constraintsKey(builtinAttribute.constraints)) {
          problem(label, "constraints differ from the built-in ones", attributeRef);
        }
      }
    }
  });

  for (const native of NATIVE_TYPES) {
    if (!mappings.some((mapping) => mapping.native === native)) {
      findings.push({
        severity: "problem",
        path: "editors.text.mappings",
        message: `the native type "${native}" is not mapped to an annotation shape`,
      });
    }
  }

  return findings;
}

/**
 * Checks the media of the Content refinements. Mirrored in `server/src/schemas/configBlocks.schema.ts`.
 * - Every Content refinement needs a medium, declared on itself or on a type it refines. A medium is forwarded down the
 *   refinement chain and can't be changed on the way.
 * - A text Content refinement must carry the annotation shape of every native mapping (inherited ones count), since its
 *   texts are built from them.
 *
 * - RAMEN's Content node itself has no medium (there are no plain Contents), so a medium on it is a problem.
 *
 * @param {ModelContext} context - The model context.
 * @param {ConfigMapping[]} mappings - The native mappings.
 * @returns {ConfigFinding[]} The problems, each with the Content type it belongs to.
 */
function checkContentMedia(context: ModelContext, mappings: ConfigMapping[]): ConfigFinding[] {
  const findings: ConfigFinding[] = [];
  const baseEntry: ContentTypeConfig | undefined = getNodeConfig(context, BASE_NODE_REF.Content);

  if (baseEntry?.medium) {
    findings.push({
      severity: "problem",
      path: `elements.classifiers["${BASE_NODE_REF.Content}"].medium`,
      message: "RAMEN's Content node has no medium, set it on its refinements",
      ref: BASE_NODE_REF.Content,
    });
  }

  for (const { ref, node } of getRefinements(context, BASE_NODE_REF.Content)) {
    const path: string = `elements.classifiers["${ref}"] ("${node.name}")`;
    const problem = (message: string): void => {
      findings.push({ severity: "problem", path, message, ref });
    };
    const ownMedium: ContentMedium | undefined = getNodeConfig(context, ref)?.medium;
    // The lineage is base-first, so the nearest ancestor with a medium is the last one. RAMEN's Content node is skipped,
    // its medium is reported above
    const ancestor = context.model
      .getNodeLineage(ref)
      .slice(1, -1)
      .map((item) => ({ name: item.name, medium: getNodeConfig(context, `${item.modelId}:${item.nodeId}`)?.medium }))
      .findLast((item) => item.medium !== undefined);

    if (ownMedium && ancestor?.medium && ownMedium !== ancestor.medium) {
      problem(
        `medium "${ownMedium}" differs from "${ancestor.medium}" of "${ancestor.name}", a refinement keeps the medium of the type it refines`,
      );
    }

    const medium: ContentMedium | undefined = ancestor?.medium ?? ownMedium;

    if (!medium) {
      problem("has no medium, declare one on it or on a type it refines");
    } else if (medium === "text") {
      const carriedRefs = new Set<string>(getShapesForNode(context, ref).map(shapeRefOf));

      for (const mapping of mappings) {
        const shape: ModelAnnotationShape | undefined = findShape(context, mapping.shape);

        // A mapping to a shape the model doesn't have is reported by `checkMappings`
        if (shape && !carriedRefs.has(mapping.shape)) {
          problem(
            `doesn't carry the annotation shape "${shape.type}" (${mapping.shape}) mapped to the native type "${mapping.native}", texts are built from it`,
          );
        }
      }
    }
  }

  return findings;
}

/**
 * Checks the mappings to system attributes (`attributes[<ref>].system`) against the model. Whether the attribute is
 * read-only in the model doesn't matter, a mapped attribute is the tool's either way.
 * Mirrored in `server/src/schemas/configBlocks.schema.ts`.
 * - The attribute must be single-valued and of the value type the system attribute needs, see
 *   {@linkcode SYSTEM_ATTRIBUTE_TYPES}.
 * - A node type or annotation shape has each system attribute at most once, inherited attributes and a shape's family
 *   node included.
 * - RAMEN base attributes and Content bodies can't be mapped, see `isProtectedAttribute`.
 * - A required CREATED_BY attribute is a warning: there is no user source yet.
 *
 * @param {ModelContext} context - The model context.
 * @returns {ConfigFinding[]} The problems and warnings, each with the attribute it belongs to.
 */
function checkSystemAttributes(context: ModelContext): ConfigFinding[] {
  const { elements } = context.config;
  const entries = [...Object.values(elements.classifiers), ...Object.values(elements.annotations)];

  if (!entries.some((entry) => Object.values(entry.attributes ?? {}).some((attribute) => attribute.system !== undefined))) {
    return [];
  }

  // Inherited attributes are in the list of every subtype, so the findings are keyed to report each once
  const findings = new Map<string, ConfigFinding>();

  for (const attributes of getSystemAttributeScopes(context)) {
    const firstByRole = new Map<SystemAttribute, ModelAttribute>();

    for (const entry of attributes) {
      const role: SystemAttribute | undefined = getAttributeConfig(context, entry)?.system;

      if (!role) {
        continue;
      }

      const attributeRef: string = attributeRefOf(entry);
      const section: "classifiers" | "annotations" = entry.ownerRef in elements.classifiers ? "classifiers" : "annotations";
      const finding = {
        severity: "problem" as const,
        path: `elements.${section}["${entry.ownerRef}"] ("${elements[section][entry.ownerRef]?.name}").attributes["${attributeRef}"] ("${entry.attribute.name}").system`,
        ref: entry.ownerRef,
        attributeRef,
      };
      if (isProtectedAttribute(context, entry)) {
        findings.set(attributeRef, {
          ...finding,
          message: `"${entry.attribute.name}" can't be mapped to ${role}: it is a RAMEN base attribute or the body of a Content, which Miso relies on`,
        });
        continue;
      }

      const expected: AttributeValueType = SYSTEM_ATTRIBUTE_TYPES[role];
      const valueType: AttributeValueType = getValueType(context, entry);
      const list: boolean = isList(entry);
      const first: ModelAttribute | undefined = firstByRole.get(role);

      if (valueType !== expected || list) {
        findings.set(attributeRef, {
          ...finding,
          message: `${role} needs a single ${expected} attribute, "${entry.attribute.name}" is ${list ? `a list of ${valueType}` : valueType}`,
        });
      }

      if (role === "CREATED_BY" && isRequired(entry)) {
        findings.set(`${attributeRef} required`, {
          ...finding,
          severity: "warning",
          message: `"${entry.attribute.name}" is required, but Miso has no user for CREATED_BY yet, so new entries fail to save; make it optional in the model`,
        });
      }

      if (first) {
        findings.set(`${attributeRefOf(first)} ${attributeRef}`, {
          ...finding,
          message: `${role} is already mapped to "${first.attribute.name}" (${attributeRefOf(first)}), map each system attribute once per node type or shape (inherited attributes count)`,
        });
      } else {
        firstByRole.set(role, entry);
      }
    }
  }

  return [...findings.values()];
}

/**
 * Checks the given data like {@linkcode parseMisoConfig}, without throwing: the settings against their schemas (the
 * kind-specific options by the section of `elements`), the model by RAMEN core, the refs of the settings and the
 * mapped shapes against the model (see `checkElements`, `checkMappings`), the media of the Content refinements
 * (see `checkContentMedia`) and the system attributes (see `checkSystemAttributes`). A format error or an invalid model
 * stops the checks; there is one problem then, and no `config`/`model`.
 *
 * @param {unknown} data - The config, e.g. the parsed JSON of a file.
 * @returns {ConfigCheckResult} The validated config and its imported model (if the format and the model are valid), and
 *   the findings.
 */
export function checkConfig(data: unknown): ConfigCheckResult {
  const result = misoConfigSchema.safeParse(data);

  if (!result.success) {
    return { findings: [{ severity: "problem", path: "", message: z.prettifyError(result.error) }] };
  }

  let model: RamenModel;

  try {
    model = RamenModel.import(structuredClone(result.data.model));
  } catch (error: unknown) {
    return {
      findings: [
        {
          severity: "problem",
          path: "",
          message: `The model in the config is invalid: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }

  const context: ModelContext = createModelContext(result.data, model);

  return {
    config: result.data,
    model,
    findings: [
      ...checkElements(result.data.model, result.data.elements),
      ...checkMappings(result.data.model, result.data.editors.text.mappings),
      ...checkContentMedia(context, result.data.editors.text.mappings),
      ...checkSystemAttributes(context),
    ],
  };
}

/**
 * Checks that the given data is a config and imports its model, see {@linkcode checkConfig}.
 *
 * @param {unknown} data - The config as received, e.g. the parsed JSON response of the API.
 * @returns {ParsedMisoConfig} The validated config, its imported model and the warnings.
 * @throws {ConfigValidationError} If the data does not match the format, the model is invalid or a ref is broken
 * (see the checks). Carries all findings.
 */
export function parseMisoConfig(data: unknown): ParsedMisoConfig {
  const { config, model, findings } = checkConfig(data);

  if (findings.some((finding) => finding.severity === "problem") || !config || !model) {
    throw new ConfigValidationError(findings);
  }

  return {
    config,
    model,
    warnings: findings.filter((finding) => finding.severity === "warning").map(formatFinding),
  };
}
