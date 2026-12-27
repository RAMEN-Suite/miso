import {
  BASE_NODE_REF,
  findShape,
  getClassifierRef,
  getMappedAttributeNames,
  getShapeConfig,
  getTextShapes,
  shapeRefOf,
  toEditorAppearance,
  type AnnotationExtent,
  type AnnotationNode,
  type ModelAnnotationShape,
  type ModelContext,
  type NativeType,
  type ShapeTextSettings,
  type TextAnnotationAppearance,
} from "../external";
import type { AnnotationMapping, NativeShape, TextAnnotationRepresentation } from "../models/types";
import { getNativeTypeConfig, NATIVE_TYPES } from "./constants";

/** An editor-owned attribute of a native type and the project's property name for it */
export interface EditorOwnedProperty {
  /** The native attribute the editor needs, e.g. `level` */
  attribute: string;
  /** The project's name for it, e.g. `n`; the attribute's name unless mapped */
  property: string;
  required: boolean;
}

/** What the text editor reads from the model and its config, see {@linkcode createConfigLookups} */
export interface TextConfigLookups {
  /** The model and its config, for model helpers */
  readonly context: ModelContext;
  /** The extent of a shape: its native type's extent if mapped, else the configured one, `range` by default */
  getAnnotationExtent(shape: ModelAnnotationShape): AnnotationExtent;
  /** The properties an annotation always keeps when pruned to its shape: its annotation node's attributes */
  getAnnotationNodeProperties(annotation: AnnotationNode): string[];
  /** `structure` if mapped to a native type, `blockClassification` for the extent `blocks`, otherwise `inline` */
  getAnnotationRepresentation(shape: ModelAnnotationShape): TextAnnotationRepresentation;
  /** The shape of an annotation from its `shapeRef`, `undefined` without one or for an unknown ref */
  getAnnotationShape(annotation: Pick<AnnotationNode, "shapeRef">): ModelAnnotationShape | undefined;
  /** The configured appearance of a shape, by shape ref */
  getAppearance(shapeRef: string): TextAnnotationAppearance | undefined;
  /** The editor-owned properties of a native type, e.g. `level` of a heading */
  getEditorOwnedProperties(native: NativeType): EditorOwnedProperty[];
  /** The native types with their mapped shapes */
  getNativeShapes(): NativeShape[];
  /** The native type a shape is mapped to */
  getNativeType(shape: ModelAnnotationShape): NativeType | undefined;
  /** The nesting priority of a structural shape (higher is more outer), `0` if not mapped */
  getPriority(shape: ModelAnnotationShape): number;
  /** The shape mapped to a native type */
  getShapeOfNative(native: NativeType): ModelAnnotationShape | undefined;
  /** Whether an annotation's shape has the extent `zeroPoint` */
  isZeroPoint(annotation: AnnotationNode): boolean;
}

/**
 * Builds the mapping between the editor's native types/attributes and the project's annotation shapes/properties from
 * `editors.text.mappings`, with attribute refs resolved to property names. A native type mapped twice keeps its first
 * mapping (the config check warns about it).
 *
 * @param {ModelContext} context - The model context to read the mappings from.
 * @returns {AnnotationMapping} The annotation mapping.
 */
function buildAnnotationMapping(context: ModelContext): AnnotationMapping {
  const shapeByNative: Partial<Record<NativeType, ModelAnnotationShape>> = {};
  const attrByNative: Partial<Record<NativeType, Record<string, string>>> = {};

  for (const mapping of context.config.editors.text.mappings) {
    const shape: ModelAnnotationShape | undefined = findShape(context, mapping.shape);

    if (!shape || shapeByNative[mapping.native]) {
      continue;
    }

    shapeByNative[mapping.native] = shape;
    attrByNative[mapping.native] = getMappedAttributeNames(context, mapping);
  }

  return { shapeByNative, attrByNative };
}

/**
 * Builds the appearances of the text annotation shapes as the editor reads them, see `toEditorAppearance`.
 *
 * @param {ModelContext} context - The model context.
 * @returns {Map<string, TextAnnotationAppearance>} The appearances by shape ref, shapes without one left out.
 */
function collectAppearances(context: ModelContext): Map<string, TextAnnotationAppearance> {
  const byRef = new Map<string, TextAnnotationAppearance>();

  for (const shape of getTextShapes(context)) {
    const settings: ShapeTextSettings | undefined = getShapeConfig(context, shape)?.editors?.text;
    const appearance: TextAnnotationAppearance | undefined = settings ? toEditorAppearance(shape, settings) : undefined;

    if (appearance) {
      byRef.set(shapeRefOf(shape), appearance);
    }
  }

  return byRef;
}

/**
 * Creates what the text editor reads from the model and its config: the native mappings, extents, representations,
 * appearances and so on. The mappings and appearances are built once, since the editor reads them for every node and
 * annotation it renders.
 *
 * @param {ModelContext} context - The model and its validated config.
 * @returns {TextConfigLookups} The lookups over the context.
 */
export function createConfigLookups(context: ModelContext): TextConfigLookups {
  const { shapeByNative, attrByNative }: AnnotationMapping = buildAnnotationMapping(context);
  const appearances: Map<string, TextAnnotationAppearance> = collectAppearances(context);
  const nativeByShapeRef = new Map<string, NativeType>(
    NATIVE_TYPES.flatMap((native) => {
      const shape: ModelAnnotationShape | undefined = shapeByNative[native];

      return shape ? [[shapeRefOf(shape), native] as const] : [];
    }),
  );

  function getAnnotationExtent(shape: ModelAnnotationShape): AnnotationExtent {
    const native: NativeType | undefined = getNativeType(shape);

    if (native) {
      return getNativeTypeConfig(native).extent;
    }

    return getShapeConfig(context, shape)?.editors?.text?.extent ?? "range";
  }

  function getAnnotationNodeProperties(annotation: AnnotationNode): string[] {
    const classifierRef: string = getClassifierRef(context, annotation) ?? BASE_NODE_REF.Annotation;

    return context.model.getAttributes(classifierRef).map((info) => info.name);
  }

  function getAnnotationRepresentation(shape: ModelAnnotationShape): TextAnnotationRepresentation {
    if (nativeByShapeRef.has(shapeRefOf(shape))) {
      return "structure";
    }

    return getShapeConfig(context, shape)?.editors?.text?.extent === "blocks" ? "blockClassification" : "inline";
  }

  function getAnnotationShape(annotation: Pick<AnnotationNode, "shapeRef">): ModelAnnotationShape | undefined {
    return annotation.shapeRef ? findShape(context, annotation.shapeRef) : undefined;
  }

  function getEditorOwnedProperties(native: NativeType): EditorOwnedProperty[] {
    const propertyByAttribute: Readonly<Record<string, string>> = attrByNative[native] ?? {};

    return getNativeTypeConfig(native).attributes.map((attribute) => ({
      attribute: attribute.name,
      property: propertyByAttribute[attribute.name] ?? attribute.name,
      required: attribute.bounds.lowerBound >= 1,
    }));
  }

  function getNativeShapes(): NativeShape[] {
    return NATIVE_TYPES.flatMap((native: NativeType): NativeShape[] => {
      const shape: ModelAnnotationShape | undefined = shapeByNative[native];

      return shape ? [{ native, shape }] : [];
    });
  }

  function getNativeType(shape: ModelAnnotationShape): NativeType | undefined {
    return nativeByShapeRef.get(shapeRefOf(shape));
  }

  function getPriority(shape: ModelAnnotationShape): number {
    const native: NativeType | undefined = getNativeType(shape);

    return native ? getNativeTypeConfig(native).priority : 0;
  }

  function isZeroPoint(annotation: AnnotationNode): boolean {
    const shape: ModelAnnotationShape | undefined = getAnnotationShape(annotation);

    return shape !== undefined && getAnnotationExtent(shape) === "zeroPoint";
  }

  return {
    context,
    getAnnotationExtent,
    getAnnotationNodeProperties,
    getAnnotationRepresentation,
    getAnnotationShape,
    getAppearance: (shapeRef: string) => appearances.get(shapeRef),
    getEditorOwnedProperties,
    getNativeShapes,
    getNativeType,
    getPriority,
    getShapeOfNative: (native: NativeType) => shapeByNative[native],
    isZeroPoint,
  };
}
