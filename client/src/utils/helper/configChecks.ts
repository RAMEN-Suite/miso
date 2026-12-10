import type { Attribute } from "@ramen-suite/core";
import type {
  AnnotationShapeConfig,
  AppearanceVariant,
  ModelAnnotationShape,
  ModelAttribute,
  ModelContext,
  NativeType,
  TextEditorSettings,
} from "../../models/types";
import type { ConfigFinding } from "../../schemas/misoConfig.schema";
import { BASE_NODE_REF } from "../../config/ramen";
import { getNativeTypeConfig } from "../../editors/text/src/config/constants";
import { textAppearanceOf } from "./appearance";

import {
  attributeRefOf,
  findAttribute,
  findShape,
  getMappedAttributeNames,
  getNodeAttributes,
  getNodeTypeOption,
  getOptions,
  getRefinements,
  getShapeConfig,
  getShapeProperties,
  getTextShapes,
  isEditable,
  isRequired,
  isVisible,
  requiresReferences,
  shapeRefOf,
} from "./modelHelper";

/**
 * Native types whose annotations are created through the annotation modal when their shape has constraints (see
 * `useInsertLineBreak`). All other native types are created by typing, without asking for any data.
 */
const NATIVES_WITH_MODAL: readonly NativeType[] = ["hardBreak"];

/**
 * Checks of the settings that need the imported model, beyond the ref checks of `checkConfig`. All findings are
 * warnings: the affected settings are ignored where they don't apply.
 *
 * - text appearance variants: properties that aren't properties of the shape, values that aren't options of the property
 * - shortcuts used by several text annotation types
 * - text editor settings missing on unmapped text shapes, or ignored on mapped shapes and shapes without text Content
 * - mappings to shapes that Content nodes can't carry, native types mapped twice
 * - required properties that are hidden or not editable and have no initial value, so the type can never be created
 * - shapes mapped to a native type with required properties or references the editor can't fill in
 *
 * @param {ModelContext} context - The model context.
 * @returns {ConfigFinding[]} The warnings, with the ref of the shape they concern.
 */
export function collectConfigWarnings(context: ModelContext): ConfigFinding[] {
  return [
    ...checkMappedShapes(context),
    ...checkRequiredFields(context),
    ...checkShortcuts(context),
    ...checkTextShapes(context),
    ...checkVariants(context),
  ];
}

/**
 * Shapes mapped to a native type that the editor creates by typing (e.g. a paragraph on Enter): it fills in only the
 * native attributes, so further required properties or required references are missing and every save fails.
 */
function checkMappedShapes(context: ModelContext): ConfigFinding[] {
  return context.config.editors.text.mappings.flatMap((mapping, index): ConfigFinding[] => {
    const shape: ModelAnnotationShape | undefined = findShape(context, mapping.shape);

    if (!shape || NATIVES_WITH_MODAL.includes(mapping.native)) {
      return [];
    }

    const mappedNames: Record<string, string> = getMappedAttributeNames(context, mapping);
    const editorOwned: string[] = getNativeTypeConfig(mapping.native).attributes.map(
      (attribute) => mappedNames[attribute.name] ?? attribute.name,
    );
    const unfilled: string[] = getShapeProperties(shape)
      .filter((entry) => isRequired(entry) && !editorOwned.includes(entry.attribute.name))
      .map((entry) => `"${entry.attribute.name}"`);
    const missing: string[] = [
      ...(unfilled.length > 0 ? [`the required properties ${unfilled.join(", ")}`] : []),
      ...(requiresReferences(context, shape) ? ["the required references"] : []),
    ];

    return missing.length > 0
      ? [
          {
            severity: "warning",
            path: `editors.text.mappings[${index}] (${mapping.native})`,
            message: `the editor creates "${shape.type}" without asking for ${missing.join(" and ")}, so saving it always fails`,
            ref: mapping.shape,
          },
        ]
      : [];
  });
}

/**
 * Required properties nobody can fill in: hidden or not editable, and without an initial value (see
 * `getNodeTypeOption`). The create modals keep their submit disabled until every required property has a value.
 */
function checkRequiredFields(context: ModelContext): ConfigFinding[] {
  const nodeTypeRefs: string[] = [BASE_NODE_REF.Collection, BASE_NODE_REF.Content, BASE_NODE_REF.Entity].flatMap((baseRef) =>
    getRefinements(context, baseRef).map(({ ref }) => ref),
  );
  const fields: { entry: ModelAttribute; initialData: Record<string, unknown>; section: string }[] = [
    ...nodeTypeRefs.flatMap((ref) => {
      const { initialData } = getNodeTypeOption(context, ref);

      // The create modals fill the attributes of RAMEN's base nodes (`label`) themselves
      return getNodeAttributes(context, ref, true).map((entry) => ({ entry, initialData, section: "classifiers" }));
    }),
    ...context.config.model.annotations.flatMap((shape) =>
      getShapeProperties(shape).map((entry) => ({ entry, initialData: {}, section: "annotations" })),
    ),
  ];
  const findings = new Map<string, ConfigFinding>();

  for (const { entry, initialData, section } of fields) {
    const attributeRef: string = attributeRefOf(entry);
    const unreachable: string | undefined = unreachableReasonOf(context, entry);

    if (unreachable && isRequired(entry) && !(entry.attribute.name in initialData) && !findings.has(attributeRef)) {
      findings.set(attributeRef, {
        severity: "warning",
        path: `elements.${section}["${entry.ownerRef}"].attributes["${attributeRef}"] ("${entry.attribute.name}")`,
        message: `is required, but ${unreachable} and without an initial value, so it can never be filled in`,
        ref: entry.ownerRef,
        attributeRef,
      });
    }
  }

  return [...findings.values()];
}

/** Shortcuts used by several text annotation types (shortcuts are only registered for these) */
function checkShortcuts(context: ModelContext): ConfigFinding[] {
  const shapesByShortcut = new Map<string, ModelAnnotationShape[]>();

  for (const shape of getTextShapes(context)) {
    const shortcut: string | undefined = getShapeConfig(context, shape)?.controls?.shortcut;

    if (shortcut) {
      shapesByShortcut.set(shortcut, [...(shapesByShortcut.get(shortcut) ?? []), shape]);
    }
  }

  return [...shapesByShortcut].flatMap(([shortcut, shapes]) =>
    shapes.length > 1
      ? shapes.map((shape): ConfigFinding => ({
          severity: "warning",
          path: `elements.annotations["${shapeRefOf(shape)}"] ("${shape.type}").controls.shortcut`,
          message: `"${shortcut}" is also configured for ${shapes
            .filter((other) => other !== shape)
            .map((other) => `"${other.type}"`)
            .join(", ")}`,
          ref: shapeRefOf(shape),
        }))
      : [],
  );
}

/**
 * Text editor settings that are missing (an unmapped text shape without them) or ignored (on a mapped shape, or on a
 * shape no text Content carries), and mappings that don't fit the text shapes.
 */
function checkTextShapes(context: ModelContext): ConfigFinding[] {
  const findings: ConfigFinding[] = [];
  const textShapes: ModelAnnotationShape[] = getTextShapes(context);
  const textShapeRefs = new Set<string>(textShapes.map(shapeRefOf));
  const mappedRefs = new Set<string>(context.config.editors.text.mappings.map((mapping) => mapping.shape));

  for (const shape of context.config.model.annotations) {
    const ref: string = shapeRefOf(shape);
    const config: AnnotationShapeConfig | undefined = getShapeConfig(context, shape);
    const hasSettings: boolean = config?.editors?.text !== undefined;
    const warn = (message: string): void => {
      findings.push({ severity: "warning", path: `elements.annotations["${ref}"] ("${shape.type}").editors.text`, message, ref });
    };

    if (!textShapeRefs.has(ref)) {
      if (hasSettings) {
        warn("ignored, no text Content carries this annotation type");
      }
    } else if (mappedRefs.has(ref)) {
      if (hasSettings) {
        warn("ignored, the mapped native type decides the extent and is drawn as document structure");
      }
    } else if (!hasSettings) {
      warn("no extent configured (defaults to range)");
    }

    if (config?.group !== undefined && (mappedRefs.has(ref) || config.editors?.text?.extent === "blocks")) {
      findings.push({
        severity: "warning",
        path: `elements.annotations["${ref}"] ("${shape.type}").group`,
        message: "ignored, the annotation type is listed in the Document tab",
        ref,
      });
    }
  }

  const mappedNativeTypes = new Set<string>();

  context.config.editors.text.mappings.forEach((mapping, index) => {
    const path: string = `editors.text.mappings[${index}] (${mapping.native})`;

    if (!textShapeRefs.has(mapping.shape)) {
      findings.push({
        severity: "warning",
        path,
        message: `"${mapping.name}" (${mapping.shape}) isn't carried by a Content type with the medium "text"`,
        ref: mapping.shape,
      });
    } else if (mappedNativeTypes.has(mapping.native)) {
      findings.push({
        severity: "warning",
        path,
        message: `native type "${mapping.native}" is mapped twice`,
        ref: mapping.shape,
      });
    } else {
      mappedNativeTypes.add(mapping.native);
    }
  });

  return findings;
}

/** The variants of the text appearances: properties of the shape, values among the property's options */
function checkVariants(context: ModelContext): ConfigFinding[] {
  const findings: ConfigFinding[] = [];

  for (const shape of context.config.model.annotations) {
    const settings: TextEditorSettings | undefined = getShapeConfig(context, shape)?.editors?.text;
    const variants: AppearanceVariant[] = textAppearanceOf(settings)?.variants ?? [];
    const ref: string = shapeRefOf(shape);
    const warn = (path: string, message: string, attributeRef?: string): void => {
      findings.push({ severity: "warning", path, message, ref, attributeRef });
    };

    variants.forEach((variant, index) => {
      const variantPath: string = `elements.annotations["${ref}"] ("${shape.type}").editors.text.appearance.variants[${index}]`;
      const attribute: Attribute | undefined = findAttribute(shape, variant.property);
      const property: ModelAttribute | undefined = attribute ? { attribute, ownerRef: ref } : undefined;
      const options: string[] | undefined = property ? getOptions(context, property)?.map(String) : undefined;

      if (!property) {
        warn(variantPath, `"${variant.property}" is no property of the annotation type, the variant is ignored`);
      }

      for (const value of Object.keys(variant.values)) {
        if (options && !options.includes(value)) {
          warn(
            `${variantPath}.values.${value}`,
            `"${value}" is not an option of the "${property?.attribute.name}" property`,
            variant.property,
          );
        }
      }
    });
  }

  return findings;
}

/** Why the user can't fill in a property: `hidden`, `not editable`, or `undefined` if they can */
function unreachableReasonOf(context: ModelContext, entry: ModelAttribute): string | undefined {
  if (!isVisible(context, entry)) {
    return "hidden";
  } else if (!isEditable(entry)) {
    return "not editable";
  }

  return undefined;
}
