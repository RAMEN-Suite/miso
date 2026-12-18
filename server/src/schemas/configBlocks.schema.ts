import { z } from "zod";
import type { Attribute, Constraint, RamenFile } from "@ramen-suite/core";
import type { ConfigMapping } from "../models/IMisoConfig.js";
import { SYSTEM_ATTRIBUTE_TYPES, SYSTEM_ATTRIBUTES, type SystemAttribute } from "../constants.js";
import type {
  AttributeOwner,
  ConfigFinding,
  ContentMedium,
  ModelAnnotationShape,
  ModelAttribute,
  ModelContext,
} from "../models/types.js";
import { BASE_NODE_REF, type AttributeValueType } from "../utils/ramen.js";
import {
  attributeRefOf,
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
} from "../utils/modelHelper.js";

// Schemas of the settings in the config (`elements`, `editors.text.mappings`) and their checks against the model.
// Mirrors `client/src/schemas/configBlocks.schema.ts`, `checkElements`/`checkMappings`/`checkContentMedia` in
// `client/src/schemas/misoConfig.schema.ts` and the native attributes in `NATIVE_TYPE_CONFIGS`
// (`client/src/editors/text/src/config/constants.ts`); keep them in sync. Not mirrored: the types, since the server only
// reads a few keys.

// ----- Native types of the text editor -----

/** An attribute the editor sets itself on a native type, in RAMEN terms */
type NativeTypeAttribute = Pick<Attribute, "name" | "typeId" | "bounds"> & {
  constraints?: Pick<Constraint, "language" | "expression">[];
};

const OPTIONAL = { lowerBound: 0, upperBound: 1 };
const REQUIRED = { lowerBound: 1, upperBound: 1 };

/** TEI `att.tableDecoration` of rows and cells */
const TABLE_DECORATION_ATTRIBUTES: NativeTypeAttribute[] = [
  { name: "rowspan", typeId: "Integer", bounds: OPTIONAL },
  { name: "colspan", typeId: "Integer", bounds: OPTIONAL },
  {
    name: "role",
    typeId: "String",
    bounds: OPTIONAL,
    constraints: [{ language: "json-schema", expression: { enum: ["data", "label"] } }],
  },
];

/** The structural types the text editor implements natively, with the attributes it sets itself */
const NATIVE_TYPE_ATTRIBUTES: Readonly<Record<string, NativeTypeAttribute[]>> = {
  paragraph: [],
  heading: [
    {
      name: "level",
      typeId: "Integer",
      bounds: REQUIRED,
      constraints: [{ language: "json-schema", expression: { minimum: 1, maximum: 6 } }],
    },
  ],
  hardBreak: [],
  table: [],
  tableRow: TABLE_DECORATION_ATTRIBUTES,
  tableCell: TABLE_DECORATION_ATTRIBUTES,
  bulletList: [],
  listItem: [],
};

const mappingSchema = z
  .strictObject({
    native: z.enum(Object.keys(NATIVE_TYPE_ATTRIBUTES) as [string, ...string[]]),
    shape: z.string(),
    name: z.string(),
    attributes: z.record(z.string(), z.string()).optional(),
  })
  .superRefine((mapping, ctx) => {
    const nativeAttributes: string[] = (NATIVE_TYPE_ATTRIBUTES[mapping.native] ?? []).map((attribute) => attribute.name);

    for (const attribute of Object.keys(mapping.attributes ?? {})) {
      if (!nativeAttributes.includes(attribute)) {
        ctx.addIssue({
          code: "custom",
          message: `Unknown attribute "${attribute}" for native type "${mapping.native}"`,
          path: ["attributes", attribute],
        });
      }
    }
  });

// ----- Icons -----

const iconSpecSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("lucide"), name: z.string() }),
  z.strictObject({ kind: z.literal("url"), url: z.string() }),
]);

const iconSpecInputSchema = z.union([z.string(), iconSpecSchema]);

// ----- Annotation styles -----

const cssTextStyleSchema = z.strictObject({
  kind: z.literal("style"),
  color: z.string().optional(),
  backgroundColor: z.string().optional(),
  fontWeight: z.string().optional(),
  fontStyle: z.string().optional(),
  fontVariant: z.string().optional(),
  fontSize: z.string().optional(),
  letterSpacing: z.string().optional(),
  verticalAlign: z.string().optional(),
  textDecorationLine: z.string().optional(),
  textDecorationStyle: z.string().optional(),
  textDecorationColor: z.string().optional(),
  textDecorationThickness: z.string().optional(),
});

const iconStyleSchema = z.strictObject({ kind: z.literal("icon"), icon: iconSpecInputSchema });

const mathDisplaySchema = z.enum(["inline", "block"]);

const mathTextStyleSchema = z.strictObject({
  kind: z.literal("math"),
  /** Attribute ref of the annotation property that holds the LaTeX notation */
  property: z.string(),
  display: mathDisplaySchema.optional(),
});

const highlightTextStyleSchema = z.discriminatedUnion("kind", [cssTextStyleSchema]);

const markerStyleSchema = z.discriminatedUnion("kind", [iconStyleSchema, mathTextStyleSchema]);

// ----- Annotation shapes -----

/**
 * Variants of a text appearance, with overrides of one kind of style. `property` is the attribute ref of an annotation
 * property.
 *
 * @param {T} overrideSchema - The schema of an override.
 * @returns The schema of the variants.
 */
function variantsSchemaOf<T extends z.ZodType>(overrideSchema: T) {
  return z.array(z.strictObject({ property: z.string(), values: z.record(z.string(), overrideSchema) }));
}

/** The text editor's settings of an annotation shape, by extent: `blocks` has no appearance */
const textEditorSettingsSchema = z.discriminatedUnion("extent", [
  z.strictObject({
    extent: z.literal("range"),
    appearance: z
      .strictObject({
        highlight: highlightTextStyleSchema.optional(),
        variants: variantsSchemaOf(z.strictObject({ highlight: highlightTextStyleSchema.optional() })).optional(),
      })
      .optional(),
  }),
  z.strictObject({
    extent: z.literal("zeroPoint"),
    appearance: z
      .strictObject({
        marker: markerStyleSchema.optional(),
        variants: variantsSchemaOf(z.strictObject({ marker: markerStyleSchema.optional() })).optional(),
      })
      .optional(),
  }),
  z.strictObject({ extent: z.literal("blocks") }),
]);

/** The settings of an annotation shape */
const annotationShapeConfigSchema = z.strictObject({
  group: z.string().optional(),
  controls: z.strictObject({ shortcut: z.string().optional() }).optional(),
  appearance: z.strictObject({ icon: iconSpecInputSchema.optional() }).optional(),
  editors: z.strictObject({ text: textEditorSettingsSchema.optional() }).optional(),
});

// ----- Node types and attributes -----

/** The settings of a node classifier. `medium` only applies to Content refinements. */
const classifierConfigSchema = z.strictObject({
  appearance: z.strictObject({ icon: iconSpecInputSchema.optional() }).optional(),
  medium: z.enum(["text", "image"]).optional(),
});

/** The settings of an attribute (or annotation shape property) */
const attributeConfigSchema = z.strictObject({
  hidden: z.boolean().optional(),
  system: z.enum(SYSTEM_ATTRIBUTES).optional(),
});

// ----- Entries of `elements` -----

/** Attribute settings keyed by attribute ref, each with the `name` hint */
const attributeEntriesSchema = z.record(z.string(), attributeConfigSchema.extend({ name: z.string() })).optional();

/** `elements`: settings by section of element kind, keyed by qualified ref, each with the `name` hint */
const elementsSchema = z.strictObject({
  classifiers: z.record(z.string(), classifierConfigSchema.extend({ name: z.string(), attributes: attributeEntriesSchema })),
  annotations: z.record(z.string(), annotationShapeConfigSchema.extend({ name: z.string(), attributes: attributeEntriesSchema })),
});

/**
 * Checks `elements` against its schema (the kind-specific options by section) and its refs against the model.
 * - A ref of an element of another kind than its section is a problem, a ref that the model doesn't have
 *   is a warning, and the entry is ignored.
 * - Attribute refs must be declared on the entry's element; any other attribute ref (removed from the model, or of
 *   another element) is a warning, and the entry is ignored.
 * - `name` hints that differ from the model are warnings, the model wins.
 *
 * @param {RamenFile} model - The raw model.
 * @param {unknown} elements - The `elements` of the config.
 * @returns {ConfigFinding[]} The problems and warnings, each with the entry it belongs to.
 */
export function checkElements(model: RamenFile, elements: unknown): ConfigFinding[] {
  const findings: ConfigFinding[] = [];
  const result = elementsSchema.safeParse(elements);

  if (!result.success) {
    findings.push({ severity: "problem", path: "elements", message: z.prettifyError(result.error) });
    return findings;
  }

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
        findings.push({ severity: "problem", path, message: `is a ${kind}, not a ${expectedKind}`, ref });
      } else {
        findings.push({ severity: "warning", path, message: "no such element in the model, the entry is ignored", ref });
      }

      return;
    }

    if (entry.name !== modelElement.name) {
      findings.push({
        severity: "warning",
        path,
        message: `name hint "${entry.name}" differs from the model's "${modelElement.name}", the model wins`,
        ref,
      });
    }

    for (const [attributeRef, attributeEntry] of Object.entries(entry.attributes ?? {})) {
      const attributePath: string = `${path}.attributes["${attributeRef}"] ("${attributeEntry.name}")`;
      const attribute: Attribute | undefined = findAttribute(modelElement.owner, attributeRef);

      if (!attribute) {
        findings.push({
          severity: "warning",
          path: attributePath,
          message: "the element declares no such attribute, the entry is ignored",
          ref,
          attributeRef,
        });
      } else if (attributeEntry.name !== attribute.name) {
        findings.push({
          severity: "warning",
          path: attributePath,
          message: `name hint "${attributeEntry.name}" differs from the model's "${attribute.name}", the model wins`,
          ref,
          attributeRef,
        });
      }
    }
  }

  for (const [ref, entry] of Object.entries(result.data.classifiers)) {
    checkEntry("classifiers", ref, entry, nodesByRef, "node classifier");
  }

  for (const [ref, entry] of Object.entries(result.data.annotations)) {
    checkEntry("annotations", ref, entry, shapesByRef, "annotation shape");
  }

  return findings;
}

/**
 * Checks the entries of `editors.text.mappings` (known native type, its attributes) against the model: the annotation
 * shape must exist (its name hint only warns), the mapped attribute refs must be properties of that shape, and the
 * shape must not override the editor's built-in attributes: each one must be a property of the shape (the mapped one,
 * otherwise the one with the built-in name) with the built-in type, cardinality and constraints. Shapes may add
 * properties of their own.
 *
 * @param {RamenFile} model - The raw model.
 * @param {ConfigMapping[]} mappings - The native mappings.
 * @returns {ConfigFinding[]} The problems and warnings, each with the mapping, shape or attribute it belongs to.
 */
export function checkMappings(model: RamenFile, mappings: ConfigMapping[]): ConfigFinding[] {
  const findings: ConfigFinding[] = [];
  const constraintsKey = (constraints: Pick<Constraint, "language" | "expression">[] | undefined): string =>
    (constraints ?? [])
      .map((constraint) => `${constraint.language}:${JSON.stringify(constraint.expression)}`)
      .sort()
      .join("|");

  mappings.forEach((mapping, index) => {
    const path: string = `editors.text.mappings[${index}] (${mapping.native})`;
    const result = mappingSchema.safeParse(mapping);

    if (!result.success) {
      findings.push({ severity: "problem", path, message: z.prettifyError(result.error) });
      return;
    }

    const shape = model.annotations.find((candidate) => shapeRefOf(candidate) === mapping.shape);

    if (!shape) {
      findings.push({
        severity: "problem",
        path,
        message: `the annotation shape "${mapping.shape}" doesn't exist in the model`,
        ref: mapping.shape,
      });
      return;
    }

    if (mapping.name !== shape.type) {
      findings.push({
        severity: "warning",
        path,
        message: `name hint "${mapping.name}" differs from the model's "${shape.type}", the model wins`,
        ref: mapping.shape,
      });
    }

    const mappedNames: Record<string, string> = {};

    for (const [nativeAttribute, attributeRef] of Object.entries(mapping.attributes ?? {})) {
      const property: Attribute | undefined = findAttribute(shape, attributeRef);

      if (property) {
        mappedNames[nativeAttribute] = property.name;
      } else {
        findings.push({
          severity: "problem",
          path: `${path}.attributes.${nativeAttribute}`,
          message: `"${attributeRef}" is no property of the annotation shape "${shape.type}"`,
          ref: mapping.shape,
          attributeRef,
        });
      }
    }

    for (const builtinAttribute of NATIVE_TYPE_ATTRIBUTES[mapping.native] ?? []) {
      const name: string = mappedNames[builtinAttribute.name] ?? builtinAttribute.name;
      const property: Attribute | undefined = shape.properties.find((candidate) => candidate.name === name);
      const label: string = `Annotation shape "${shape.type}" (${mapping.shape}).${name}, built-in attribute "${builtinAttribute.name}" of "${mapping.native}"`;
      const problem = (message: string): ConfigFinding => ({
        severity: "problem",
        path: label,
        message,
        ref: mapping.shape,
      });

      if (!property) {
        findings.push(problem("missing, the editor sets it"));
      } else {
        if (property.typeId !== builtinAttribute.typeId) {
          findings.push(problem(`type "${property.typeId}" overrides the built-in "${builtinAttribute.typeId}"`));
        }

        if (
          property.bounds.lowerBound !== builtinAttribute.bounds.lowerBound ||
          property.bounds.upperBound !== builtinAttribute.bounds.upperBound
        ) {
          findings.push(
            problem(
              `bounds ${property.bounds.lowerBound}..${property.bounds.upperBound} override the built-in ${builtinAttribute.bounds.lowerBound}..${builtinAttribute.bounds.upperBound}`,
            ),
          );
        }

        if (constraintsKey(property.constraints) !== constraintsKey(builtinAttribute.constraints)) {
          findings.push(problem("constraints differ from the built-in ones"));
        }
      }
    }
  });

  return findings;
}

/**
 * The medium a Content type's own `elements.classifiers` entry declares.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} nodeRef - Qualified ref of the Content type.
 * @returns {ContentMedium | undefined} The medium, `undefined` if the entry declares none.
 */
function ownMediumOf(context: ModelContext, nodeRef: string): ContentMedium | undefined {
  const medium: unknown = getNodeConfig(context, nodeRef)?.medium;

  return medium === "text" || medium === "image" ? medium : undefined;
}

/**
 * Checks the media of the Content refinements. Mirrors `checkContentMedia` in `client/src/schemas/misoConfig.schema.ts`.
 * - Every Content refinement needs a medium, declared on itself or on a type it refines. A medium is forwarded down the
 *   refinement chain and can't be changed on the way.
 * - A text Content refinement must carry the annotation shape of every native mapping (inherited ones count), since its
 *   texts are built from them.
 *
 * - RAMEN's Content node itself has no medium (there are no plain Contents), so a medium on it is a problem.
 *
 * @param {ModelContext} context - The model context.
 * @param {ConfigMapping[]} mappings - The native mappings.
 * @returns {ConfigFinding[]} The problems, each naming the Content type it belongs to.
 */
export function checkContentMedia(context: ModelContext, mappings: ConfigMapping[]): ConfigFinding[] {
  const findings: ConfigFinding[] = [];

  if (ownMediumOf(context, BASE_NODE_REF.Content)) {
    findings.push({
      severity: "problem",
      path: `elements.classifiers["${BASE_NODE_REF.Content}"].medium`,
      message: "RAMEN's Content node has no medium, set it on its refinements",
      ref: BASE_NODE_REF.Content,
    });
  }

  for (const { ref, node } of getRefinements(context, BASE_NODE_REF.Content)) {
    const path: string = `elements.classifiers["${ref}"] ("${node.name}")`;
    const ownMedium: ContentMedium | undefined = ownMediumOf(context, ref);
    // The lineage is base-first, so the nearest ancestor with a medium is the last one. RAMEN's Content node is skipped,
    // its medium is reported above
    const ancestor: { name: string; medium: ContentMedium | undefined } | undefined = context.model
      .getNodeLineage(ref)
      .slice(1, -1)
      .map((item) => ({ name: item.name, medium: ownMediumOf(context, `${item.modelId}:${item.nodeId}`) }))
      .reverse()
      .find((item) => item.medium !== undefined);

    if (ownMedium && ancestor?.medium && ownMedium !== ancestor.medium) {
      findings.push({
        severity: "problem",
        path,
        message: `medium "${ownMedium}" differs from "${ancestor.medium}" of "${ancestor.name}", a refinement keeps the medium of the type it refines`,
        ref,
      });
    }

    const medium: ContentMedium | undefined = ancestor?.medium ?? ownMedium;

    if (!medium) {
      findings.push({ severity: "problem", path, message: "has no medium, declare one on it or on a type it refines", ref });
    } else if (medium === "text") {
      const carriedRefs = new Set<string>(getShapesForNode(context, ref).map(shapeRefOf));

      for (const mapping of mappings) {
        const shape: ModelAnnotationShape | undefined = findShape(context, mapping.shape);

        // A mapping to a shape the model doesn't have is reported by `checkMappings`
        if (shape && !carriedRefs.has(mapping.shape)) {
          findings.push({
            severity: "problem",
            path,
            message: `doesn't carry the annotation shape "${shape.type}" (${mapping.shape}) mapped to the native type "${mapping.native}", texts are built from it`,
            ref,
          });
        }
      }
    }
  }

  return findings;
}

/**
 * Checks the mappings to system attributes (`attributes[<ref>].system`) against the model. Whether the attribute is
 * read-only in the model doesn't matter, a mapped attribute is the tool's either way.
 * Mirrors `checkSystemAttributes` in `client/src/schemas/misoConfig.schema.ts`.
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
export function checkSystemAttributes(context: ModelContext): ConfigFinding[] {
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
      const role: SystemAttribute | undefined = getAttributeConfig(context, entry)?.system as SystemAttribute | undefined;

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
 * Runs all checks of the settings against the model: {@linkcode checkElements}, {@linkcode checkMappings},
 * {@linkcode checkContentMedia} and {@linkcode checkSystemAttributes}.
 *
 * @param {ModelContext} context - The config with a model RAMEN core accepted.
 * @returns {ConfigFinding[]} The problems and warnings of all checks.
 */
export function checkConfigSettings(context: ModelContext): ConfigFinding[] {
  const { config } = context;

  return [
    ...checkElements(config.model, config.elements),
    ...checkMappings(config.model, config.editors.text.mappings),
    ...checkContentMedia(context, config.editors.text.mappings),
    ...checkSystemAttributes(context),
  ];
}
