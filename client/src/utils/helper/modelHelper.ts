import {
  Attribute,
  BuiltinType,
  Constraint,
  DataType,
  Diagnostic,
  ModelRef,
  Node,
  RamenModel,
  Relation,
} from "@ramen-suite/core";
import {
  BASE_NODE_LABEL_BY_REF,
  BASE_NODE_REF,
  BASE_NODE_REFS,
  BUILTIN_TYPES,
  DATA_VALIDATION_OPTIONS,
  VALUE_TYPE_BY_FORMAT,
  filterBaseNodeLabels,
  AttributeValueType,
  FormatValueType,
} from "../../config/ramen";
import { MEDIUM_ATTRIBUTES } from "../../config/medium";
import type { SystemAttribute } from "../../config/systemAttributes";
import type {
  AnnotationShapeConfig,
  AttributeConfig,
  AttributeOwner,
  BaseNodeProperties,
  BaseNodeLabel,
  ContentMedium,
  ContentTypeConfig,
  ModelAnnotationShape,
  ModelAttribute,
  ModelContext,
  Node as DataNode,
  NodeTypeOption,
  RefResolution,
} from "../../models/types";
import type { ConfigMapping, MisoConfig } from "../../schemas/misoConfig.schema";
import ConfigValidationError from "../../errors/configValidation.error";

/**
 * Accessors on the model and the config. Everything model-related and the app's settings of model elements are read
 * through these functions.
 *
 * - Model questions (lineage, attributes, data types, annotation shapes of a node, value validation) are answered by
 *   RAMEN core.
 * - The settings of an element come from its entry in `elements.classifiers`/`elements.annotations` (RAMEN base
 *   elements included), keyed by its qualified ref; attribute settings from the `attributes` of their owner's entry,
 *   keyed by attribute ref. The editor's native types are mapped in `editors.text.mappings`.
 *
 * All functions take a `ModelContext` and work with RAMEN core's types; `ModelAttribute` only adds the declaring element
 * to an attribute. Elements are referenced by
 * qualified refs (`<modelId>:<id>`, see {@linkcode qualify}).
 *
 * Mirrored on the server (`server/src/utils/modelHelper.ts`), keep both in sync.
 *
 * @packageDocumentation
 */

/** A `REFERS_TO` rule of an annotation shape that isn't fulfilled yet, see {@linkcode getMissingReferences} */
export interface MissingReference {
  /** Qualified refs of the node types that fulfil the rule (or their refinements) */
  targetRefs: string[];
  /** How many references to them are still missing */
  missing: number;
}

/** An outgoing relation rule of an annotation shape with the targets of its `REFERS_TO` relations */
interface ReferenceRule {
  targetRefs: string[];
  bounds: ModelAnnotationShape["relations"][number]["bounds"];
}

/** The base labels in the order they are checked when a node's labels can't be resolved */
const BASE_NODE_LABEL_PRIORITY: readonly BaseNodeLabel[] = ["Entity", "Collection", "Content", "Annotation"];

/**
 * The attribute ref of an attribute (`<modelId>:<attributeId>`), as the config refers to it. The counterpart of
 * {@linkcode findAttribute}.
 *
 * @param {ModelAttribute} entry - The attribute.
 * @returns {string} The attribute ref, in the model of its declaring element.
 */
export function attributeRefOf(entry: ModelAttribute): string {
  return ModelRef.qualify(modelIdOf(entry.ownerRef), entry.attribute.id);
}

/**
 * Whether a carrier may get another annotation of the shape: none of the `HAS_ANNOTATION` relations it counts for has
 * reached its upper bound per carrier (`to.bounds`), as RAMEN core validates it.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} carrierRef - Qualified ref of the carrier's classifier.
 * @param {ModelAnnotationShape} shape - The shape of the new annotation.
 * @param {ModelAnnotationShape[]} carriedShapes - The shapes of the carrier's annotations, one per annotation.
 * @returns {boolean} `true` if the annotation can be added.
 */
export function canAddCarriedAnnotation(
  context: ModelContext,
  carrierRef: string,
  shape: ModelAnnotationShape,
  carriedShapes: ModelAnnotationShape[],
): boolean {
  return carrierRelationRefsOf(context, carrierRef, shape).every((relationRef) => {
    const { upperBound } = carrierBoundsOf(context, relationRef);

    return upperBound === -1 || countCarried(context, carrierRef, relationRef, carriedShapes) < upperBound;
  });
}

/**
 * Whether a node of a type may be part of a Collection of another type: a `PART_OF` is declared between them, not only
 * allowed through RAMEN's base relation. Without a parent, whether it may stand at the top level (see
 * {@linkcode requiresParent}).
 *
 * @param {ModelContext} context - The model context.
 * @param {string} nodeRef - Classifier ref of the node.
 * @param {string | null} parentRef - Classifier ref of the parent Collection, `null` for the top level.
 * @returns {boolean} `true` if the node may be placed there.
 */
export function canBePartOf(context: ModelContext, nodeRef: string, parentRef: string | null): boolean {
  if (parentRef === null) {
    return !requiresParent(context, nodeRef);
  }

  return resolveDeclaredRelationRef(context, nodeRef, "PART_OF", parentRef).ref !== null;
}

/**
 * Whether a carrier may lose one of its annotations of the shape: none of the `HAS_ANNOTATION` relations it counts
 * for would fall below its lower bound per carrier (`to.bounds`).
 *
 * @param {ModelContext} context - The model context.
 * @param {string} carrierRef - Qualified ref of the carrier's classifier.
 * @param {ModelAnnotationShape} shape - The shape of the annotation to delete.
 * @param {ModelAnnotationShape[]} carriedShapes - The shapes of the carrier's annotations, one per annotation.
 * @returns {boolean} `true` if the annotation can be deleted.
 */
export function canDeleteCarriedAnnotation(
  context: ModelContext,
  carrierRef: string,
  shape: ModelAnnotationShape,
  carriedShapes: ModelAnnotationShape[],
): boolean {
  return carrierRelationRefsOf(context, carrierRef, shape).every(
    (relationRef) =>
      countCarried(context, carrierRef, relationRef, carriedShapes) > carrierBoundsOf(context, relationRef).lowerBound,
  );
}

/** How many annotations a carrier may have through a `HAS_ANNOTATION` relation; unrestricted if it can't be resolved */
function carrierBoundsOf(context: ModelContext, relationRef: string): { lowerBound: number; upperBound: number } {
  return context.model.getRelation(relationRef)?.to.bounds ?? { lowerBound: 0, upperBound: -1 };
}

/**
 * The `HAS_ANNOTATION` relations an annotation of the shape counts for on a carrier: the most specific one and its
 * super relations. Empty if the relation can't be resolved.
 */
function carrierRelationRefsOf(context: ModelContext, carrierRef: string, shape: ModelAnnotationShape): string[] {
  const { ref } = resolveRelationRef(context, carrierRef, "HAS_ANNOTATION", familyRefOf(shape));

  return ref ? [ref, ...relationSuperRefsOf(context, ref)] : [];
}

/** How many of the carrier's annotations count for a `HAS_ANNOTATION` relation */
function countCarried(
  context: ModelContext,
  carrierRef: string,
  relationRef: string,
  carriedShapes: ModelAnnotationShape[],
): number {
  return carriedShapes.filter((shape) => carrierRelationRefsOf(context, carrierRef, shape).includes(relationRef)).length;
}

/** How many of the references count for a rule: those to its targets or their refinements */
function countReferences(context: ModelContext, rule: ReferenceRule, referencedRefs: string[]): number {
  return referencedRefs.filter((ref) => isAllowedTarget(context, ref, rule.targetRefs)).length;
}

/**
 * Creates the context the accessors work on.
 *
 * @param {MisoConfig} config - The validated Miso config.
 * @param {RamenModel} model - The model of the config, imported by RAMEN core.
 * @returns {ModelContext} The context.
 */
export function createModelContext(config: MisoConfig, model: RamenModel): ModelContext {
  return { model, config };
}

/**
 * The values of the first `json-schema` constraint with an `enum` of only strings or only numbers.
 *
 * @param {Constraint[]} constraints - The constraints to search.
 * @returns {string[] | number[] | undefined} The values, `undefined` if there is no such constraint.
 */
function enumConstraintValues(constraints: Constraint[]): string[] | number[] | undefined {
  for (const constraint of constraints) {
    const values: unknown =
      constraint.language === "json-schema" && typeof constraint.expression === "object" ? constraint.expression.enum : undefined;

    if (Array.isArray(values) && values.length > 0) {
      if (values.every((value) => typeof value === "string")) {
        return values;
      } else if (values.every((value) => typeof value === "number")) {
        return values;
      }
    }
  }

  return undefined;
}

/**
 * The qualified ref of the Annotation node (family) an annotation shape is declared on: RAMEN's Annotation node or a
 * refinement of it.
 * Annotations of the shape are stored as nodes of that family, with the shape's name in their `type` property.
 *
 * @param {ModelAnnotationShape} shape - The annotation shape.
 * @returns {string} The qualified ref of the family node.
 */
export function familyRefOf(shape: ModelAnnotationShape): string {
  return qualify(shape.annotationId, shape.modelId);
}

/**
 * Looks up an attribute the given element declares itself (inherited ones not included) by its attribute ref
 * (`<modelId>:<attributeId>`). The config always names attribute refs under their element, so no model-wide lookup
 * is needed.
 *
 * @param {AttributeOwner} owner - The node classifier or annotation shape.
 * @param {string} attributeRef - The attribute ref.
 * @returns {Attribute | undefined} The attribute (a property for shapes), `undefined` if the element doesn't declare it.
 */
export function findAttribute(owner: AttributeOwner, attributeRef: string): Attribute | undefined {
  const attributes: readonly Attribute[] = "properties" in owner ? owner.properties : owner.attributes;

  return attributes.find((attribute) => `${owner.modelId}:${attribute.id}` === attributeRef);
}

/**
 * Looks up an annotation shape in the `annotations` list of the config's model, by comparing `<modelId>:<id>` of each
 * entry with the given ref. Also tells shapes and nodes apart: node refs never match, since nodes are classifiers.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} ref - Qualified ref (`<modelId>:<id>`) of the shape. Local refs don't match, see {@linkcode qualify}.
 * @returns {ModelAnnotationShape | undefined} The shape as it is in the config's model, `undefined` if there is none
 *   with that ref.
 */
export function findShape(context: ModelContext, ref: string): ModelAnnotationShape | undefined {
  return context.config.model.annotations.find((shape) => `${shape.modelId}:${shape.id}` === ref);
}

/**
 * The value type of a data type by its `format` constraint.
 *
 * @param {DataType} dataType - The data type.
 * @returns {FormatValueType | undefined} The value type, `undefined` if it has no format of {@linkcode VALUE_TYPE_BY_FORMAT}.
 */
function formatValueType(dataType: DataType): FormatValueType | undefined {
  const byFormat: Readonly<Record<string, FormatValueType | undefined>> = VALUE_TYPE_BY_FORMAT;

  for (const constraint of dataType.constraints ?? []) {
    if (constraint.language === "format" && typeof constraint.expression === "string") {
      const valueType: FormatValueType | undefined = byFormat[constraint.expression];

      if (valueType) {
        return valueType;
      }
    }
  }

  return undefined;
}

/**
 * The config of an attribute: its entry in the `attributes` of its declaring element's entry (in
 * `elements.classifiers` or `elements.annotations`), so it applies to all subtypes.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute} entry - The attribute.
 * @returns {AttributeConfig | undefined} The entry, `undefined` if the attribute has none.
 */
export function getAttributeConfig(context: ModelContext, entry: ModelAttribute): AttributeConfig | undefined {
  const { classifiers, annotations } = context.config.elements;
  const ownerEntry = classifiers[entry.ownerRef] ?? annotations[entry.ownerRef];

  return ownerEntry?.attributes?.[attributeRefOf(entry)];
}

/**
 * The RAMEN base node a node refines, as its label: from the lineage of its classifier. For nodes whose labels can't be
 * resolved, the base label among their labels is taken (RAMEN's base labels are fixed, every node is stored with one).
 *
 * @param {ModelContext} context - The model context.
 * @param {DataNode<BaseNodeProperties>} node - The node.
 * @returns {BaseNodeLabel | undefined} The base node label, `undefined` if the node has none.
 */
export function getBaseNodeLabel(context: ModelContext, node: DataNode<BaseNodeProperties>): BaseNodeLabel | undefined {
  const classifierRef: string | null = getClassifierRef(context, node);
  const baseNodeRef: string | undefined = classifierRef ? getBaseNodeRef(context, classifierRef) : undefined;

  if (baseNodeRef) {
    return BASE_NODE_LABEL_BY_REF[baseNodeRef];
  } else {
    return BASE_NODE_LABEL_PRIORITY.find((label) => node.nodeLabels.includes(label));
  }
}

/**
 * The qualified ref of the RAMEN base node a node refines, from its base-first lineage.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} nodeRef - Qualified ref of the node.
 * @returns {string | undefined} One of {@linkcode BASE_NODE_REF}, or `undefined` for unknown nodes.
 */
export function getBaseNodeRef(context: ModelContext, nodeRef: string): string | undefined {
  const root = context.model.getNodeLineage(nodeRef)[0];

  return root ? `${root.modelId}:${root.nodeId}` : undefined;
}

/**
 * The classifier of a node: the `classifierRef` the server resolved, otherwise resolved here from the labels (nodes
 * created by the client have no `classifierRef`).
 *
 * @param {ModelContext} context - The model context.
 * @param {DataNode<BaseNodeProperties>} node - The node.
 * @returns {string | null} The qualified ref of the classifier, `null` if the labels can't be resolved.
 */
export function getClassifierRef(context: ModelContext, node: DataNode<BaseNodeProperties>): string | null {
  if (node.classifierRef !== undefined) {
    return node.classifierRef;
  } else {
    return resolveClassifierRef(context, node.nodeLabels).ref;
  }
}

/**
 * Qualified refs of the RAMEN Content node and its refinements.
 *
 * @param {ModelContext} context - The model context.
 * @returns {string[]} The refs, the base node first.
 */
export function getContentCarrierRefs(context: ModelContext): string[] {
  return [BASE_NODE_REF.Content, ...getRefinements(context, BASE_NODE_REF.Content).map(({ ref }) => ref)];
}

/**
 * The medium of a Content type: the nearest configured `medium` along its lineage. A medium is forwarded down the
 * refinement chain and may not change on the way (see `checkContentMedia`).
 *
 * @param {ModelContext} context - The model context.
 * @param {string} contentRef - Qualified ref of the Content type.
 * @returns {ContentMedium | undefined} The configured medium, `undefined` if none is configured along the lineage (a
 *   config problem for Content refinements; RAMEN's Content node has none).
 */
export function getContentMedium(context: ModelContext, contentRef: string): ContentMedium | undefined {
  // The lineage is base-first, the nearest configuration wins
  for (const item of [...context.model.getNodeLineage(contentRef)].reverse()) {
    const medium: ContentMedium | undefined = getNodeConfig(context, `${item.modelId}:${item.nodeId}`)?.medium;

    if (medium) {
      return medium;
    }
  }

  return undefined;
}

/**
 * The declared DataType of an attribute, `undefined` for built-in types.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute} entry - The attribute.
 * @returns {DataType | undefined} The data type.
 */
export function getDataType(context: ModelContext, entry: ModelAttribute): DataType | undefined {
  const typeRef: string = getTypeRef(entry);

  return BUILTIN_TYPES.includes(typeRef) ? undefined : context.model.getDataType(typeRef);
}

/**
 * The items of a list value that RAMEN core rejects, e.g. empty items or items of the wrong type. The list as a whole
 * (e.g. its number of items) is checked by {@linkcode validateValue}.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute} entry - The list attribute.
 * @param {unknown[]} items - The items.
 * @returns {Set<number>} The indexes of the invalid items.
 * @throws {ConfigValidationError} If RAMEN core doesn't know the attribute on the node or shape (a broken config).
 */
export function getInvalidItemIndexes(context: ModelContext, entry: ModelAttribute, items: unknown[]): Set<number> {
  // Core points to an item with the path `/value/<index>`
  return new Set(
    valueErrorsOf(context, entry, items).flatMap((diagnostic) => {
      const match: RegExpMatchArray | null = diagnostic.path?.match(/^\/value\/(\d+)$/) ?? null;

      return match ? [Number(match[1])] : [];
    }),
  );
}

/**
 * The attribute names of a mapping: native attribute -> name of the shape property its attribute ref points to.
 * Unresolvable refs are left out (the loader rejects them).
 *
 * @param {ModelContext} context - The model context.
 * @param {ConfigMapping} mapping - The mapping.
 * @returns {Record<string, string>} The property names by native attribute.
 */
export function getMappedAttributeNames(context: ModelContext, mapping: ConfigMapping): Record<string, string> {
  const shape: ModelAnnotationShape | undefined = findShape(context, mapping.shape);
  const names: Record<string, string> = {};

  if (!shape) {
    return names;
  }

  for (const [nativeAttribute, attributeRef] of Object.entries(mapping.attributes ?? {})) {
    const property: Attribute | undefined = findAttribute(shape, attributeRef);

    if (property) {
      names[nativeAttribute] = property.name;
    }
  }

  return names;
}

/**
 * The name of the attribute holding the body of a Content (e.g. `text`), from its medium, see
 * {@linkcode MEDIUM_ATTRIBUTES}.
 *
 * Kept here rather than next to the constant, unlike other config accessors, since
 * `config/medium.ts` importing this module would create an import cycle.
 *
 * @param {ModelContext} context - The model context.
 * @param {DataNode<BaseNodeProperties>} content - The Content.
 * @returns {string | undefined} The attribute name, `undefined` if the Content's medium has no body attribute.
 */
export function getMediumAttributeName(context: ModelContext, content: DataNode<BaseNodeProperties>): string | undefined {
  const medium: ContentMedium | undefined = getContentMedium(
    context,
    getClassifierRef(context, content) ?? BASE_NODE_REF.Content,
  );

  return medium ? MEDIUM_ATTRIBUTES[medium] : undefined;
}

/**
 * The `REFERS_TO` rules of an annotation shape whose lower bound isn't reached yet, e.g. a required Person.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAnnotationShape} shape - The annotation shape.
 * @param {string[]} referencedRefs - Classifier refs of the nodes the annotation refers to, one per reference.
 * @returns {MissingReference[]} The unfulfilled rules, empty if the references are complete.
 */
export function getMissingReferences(
  context: ModelContext,
  shape: ModelAnnotationShape,
  referencedRefs: string[],
): MissingReference[] {
  return getReferenceRules(context, shape).flatMap((rule) => {
    const missing: number = rule.bounds.lowerBound - countReferences(context, rule, referencedRefs);

    return missing > 0 ? [{ targetRefs: rule.targetRefs, missing }] : [];
  });
}

/**
 * The attributes visible on a node (own and inherited), without identity attributes like `uuid`.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} nodeRef - Qualified ref of the node.
 * @param {boolean} [withoutBaseNode] - Leave out the attributes declared by the RAMEN base node (e.g. `label`).
 * @returns {ModelAttribute[]} The attributes, most general first.
 */
export function getNodeAttributes(context: ModelContext, nodeRef: string, withoutBaseNode: boolean = false): ModelAttribute[] {
  return context.model
    .getAttributes(nodeRef)
    .map((info) => {
      const ownerRef: string = `${info.declaredBy.modelId}:${info.declaredBy.nodeId}`;
      const attribute: Attribute | undefined = context.model
        .getNode(ownerRef)
        ?.attributes.find((candidate) => candidate.id === info.attributeId);

      return attribute ? { attribute, ownerRef } : undefined;
    })
    .filter((entry): entry is ModelAttribute => entry !== undefined && entry.attribute.isKey !== true)
    .filter((entry) => !withoutBaseNode || !BASE_NODE_REFS.includes(entry.ownerRef));
}

/**
 * The config of a node: its entry in `elements.classifiers` (RAMEN base nodes included). No lineage fallback, see
 * e.g. {@linkcode getContentMedium} for that.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} nodeRef - Qualified ref of the node.
 * @returns {ContentTypeConfig | undefined} The entry, `undefined` if the node has none.
 */
export function getNodeConfig(context: ModelContext, nodeRef: string): ContentTypeConfig | undefined {
  return context.config.elements.classifiers[nodeRef];
}

/**
 * A node type as an option for creating nodes: its classifier, name, the labels its nodes are stored with (the names
 * of its lineage, base first, e.g. `Collection, Letter`) and the values new nodes start with.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} classifierRef - Qualified ref of the node type.
 * @returns {NodeTypeOption} The option.
 */
export function getNodeTypeOption(context: ModelContext, classifierRef: string): NodeTypeOption {
  const nodeLabels: string[] = context.model.getNodeLineage(classifierRef).map((item) => item.name);
  const initialData: Record<string, unknown> = Object.fromEntries(
    getNodeAttributes(context, classifierRef)
      .filter((entry) => isRequired(entry) && !isList(entry) && getValueType(context, entry) === "Boolean")
      .map((entry) => [entry.attribute.name, false]),
  );

  return {
    classifierRef,
    name: context.model.getNode(classifierRef)?.name ?? nodeLabels.at(-1) ?? classifierRef,
    nodeLabels,
    initialData,
  };
}

/**
 * The allowed values of an attribute: the literals of its data type, otherwise the `enum` of a `json-schema` constraint
 * on the attribute or its data type.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute} entry - The attribute.
 * @returns {string[] | number[] | undefined} The values, `undefined` if the attribute is not an enum.
 */
export function getOptions(context: ModelContext, entry: ModelAttribute): string[] | number[] | undefined {
  const dataType: DataType | undefined = getDataType(context, entry);
  const literals = dataType?.literals ?? [];

  if (literals.length === 0) {
    return enumConstraintValues([...(entry.attribute.constraints ?? []), ...(dataType?.constraints ?? [])]);
  } else if (dataType?.baseType === "Integer" || dataType?.baseType === "Float") {
    return literals.map((literal) => literal.value ?? Number(literal.literal ?? literal.name));
  } else {
    return literals.map((literal) => literal.literal ?? literal.name);
  }
}

/**
 * The outgoing relation rules of an annotation shape that contain `REFERS_TO` relations. Each rule's bounds count all
 * its relations together.
 */
function getReferenceRules(context: ModelContext, shape: ModelAnnotationShape): ReferenceRule[] {
  return shape.relations
    .filter((rule) => rule.direction === "outgoing")
    .map((rule) => ({
      bounds: rule.bounds,
      targetRefs: rule.relationIds.flatMap((relationId) => {
        const relationRef: string = qualify(relationId, shape.modelId);
        const relation: Relation | undefined = context.model.getRelation(relationRef);

        return relation?.name === "REFERS_TO" ? [qualify(relation.to.nodeId, modelIdOf(relationRef))] : [];
      }),
    }))
    .filter((rule) => rule.targetRefs.length > 0);
}

/**
 * The node types an annotation shape may (still) refer to: the targets of its outgoing `REFERS_TO` relation rules. A
 * target also allows its refinements, see {@linkcode isAllowedTarget}.
 *
 * A rule's upper bound counts all its relations together: once as many references to its targets exist (e.g. one for
 * `0..1`), its targets are left out, unless another rule with room allows them too.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAnnotationShape} shape - The annotation shape.
 * @param {string[]} [referencedRefs] - Classifier refs of the nodes the annotation already refers to, one per reference.
 * @returns {string[]} Qualified refs of the target node types.
 */
export function getReferenceTargetRefs(
  context: ModelContext,
  shape: ModelAnnotationShape,
  referencedRefs: string[] = [],
): string[] {
  const targetRefs: string[] = getReferenceRules(context, shape).flatMap((rule) => {
    const count: number = countReferences(context, rule, referencedRefs);
    const isFull: boolean = rule.bounds.upperBound !== -1 && count >= rule.bounds.upperBound;

    return isFull ? [] : rule.targetRefs;
  });

  return [...new Set(targetRefs)];
}

/**
 * The refinements of a RAMEN base node (base nodes themselves excluded), in model order.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} baseNodeRef - One of {@linkcode BASE_NODE_REF}.
 * @returns {{ ref: string; node: Node }[]} The refinements with their qualified refs.
 */
export function getRefinements(context: ModelContext, baseNodeRef: string): { ref: string; node: Node }[] {
  return context.config.model.classifiers
    .filter((classifier): classifier is Node & { modelId: string } => classifier.kind === "Node")
    .map((node) => ({ ref: `${node.modelId}:${node.id}`, node: node }))
    .filter(({ ref }) => !BASE_NODE_REFS.includes(ref) && getBaseNodeRef(context, ref) === baseNodeRef);
}

/**
 * The config of an annotation shape (group, controls, appearance, editors): its entry in `elements.annotations`. The
 * native mapping is not part of it, see {@linkcode getMappingForShape}.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAnnotationShape} shape - The annotation shape.
 * @returns {AnnotationShapeConfig | undefined} The entry, `undefined` if the shape has none.
 */
export function getShapeConfig(context: ModelContext, shape: ModelAnnotationShape): AnnotationShapeConfig | undefined {
  return context.config.elements.annotations[shapeRefOf(shape)];
}

/**
 * The properties of an annotation shape, without the shared attributes of its family node (`uuid`, `selector` ...).
 *
 * @param {ModelAnnotationShape} shape - The annotation shape.
 * @returns {ModelAttribute[]} The properties, each owned by the shape.
 */
export function getShapeProperties(shape: ModelAnnotationShape): ModelAttribute[] {
  return shape.properties.map((attribute) => ({ attribute, ownerRef: shapeRefOf(shape) }));
}

/**
 * The annotation shapes a node may carry, from the model's relations.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} nodeRef - Qualified ref of the carrier.
 * @returns {ModelAnnotationShape[]} The shapes, in the order of the advisor.
 */
export function getShapesForNode(context: ModelContext, nodeRef: string): ModelAnnotationShape[] {
  return context.model
    .suggestAnnotationShapesForNode(nodeRef)
    .map((suggestion) => findShape(context, `${suggestion.modelId}:${suggestion.annotationId}`))
    .filter((shape): shape is ModelAnnotationShape => shape !== undefined);
}

/**
 * The attributes of a node type mapped to system attributes (inherited ones included), by system attribute.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} nodeRef - Qualified ref of the node type.
 * @returns {Partial<Record<SystemAttribute, ModelAttribute>>} The mapped attributes.
 */
export function getSystemAttributes(context: ModelContext, nodeRef: string): Partial<Record<SystemAttribute, ModelAttribute>> {
  const result: Partial<Record<SystemAttribute, ModelAttribute>> = {};

  for (const entry of getNodeAttributes(context, nodeRef)) {
    const role: SystemAttribute | undefined = getAttributeConfig(context, entry)?.system;

    if (role) {
      result[role] = entry;
    }
  }

  return result;
}

/**
 * The attribute lists in which each system attribute may be mapped at most once: those of every node type (inherited
 * ones included) and of every annotation shape (with its family node's, as the server stamps them).
 *
 * @param {ModelContext} context - The model context.
 * @returns {ModelAttribute[][]} The lists; inherited attributes are in several.
 */
export function getSystemAttributeScopes(context: ModelContext): ModelAttribute[][] {
  const { model } = context.config;

  return [
    ...model.classifiers
      .filter((classifier) => classifier.kind === "Node")
      .map((classifier) => getNodeAttributes(context, `${classifier.modelId}:${classifier.id}`)),
    ...model.annotations.map((shape) => [...getNodeAttributes(context, familyRefOf(shape)), ...getShapeProperties(shape)]),
  ];
}

/**
 * The annotation shapes text Content types may carry, each once. Shapes only carried by image Content are left out.
 *
 * @param {ModelContext} context - The model context.
 * @returns {ModelAnnotationShape[]} The shapes, in the order of the text Content types.
 */
export function getTextShapes(context: ModelContext): ModelAnnotationShape[] {
  const byRef = new Map<string, ModelAnnotationShape>();
  const textRefs: string[] = getContentCarrierRefs(context).filter((ref) => getContentMedium(context, ref) === "text");

  for (const shape of textRefs.flatMap((ref) => getShapesForNode(context, ref))) {
    byRef.set(shapeRefOf(shape), shape);
  }

  return [...byRef.values()];
}

/**
 * The type names of a node along its lineage below the RAMEN base node, joined with " › " (e.g. "Text › Translation").
 * For nodes whose labels can't be resolved, their labels without the base label.
 *
 * @param {ModelContext} context - The model context.
 * @param {DataNode<BaseNodeProperties>} node - The node.
 * @returns {string} The type names, empty for a plain base node.
 */
export function getTypeLabelText(context: ModelContext, node: DataNode<BaseNodeProperties>): string {
  const classifierRef: string | null = getClassifierRef(context, node);

  if (!classifierRef) {
    return filterBaseNodeLabels(node.nodeLabels).join(" › ");
  }

  // The lineage is base-first, so the first item is the RAMEN base node
  return context.model
    .getNodeLineage(classifierRef)
    .slice(1)
    .map((item) => item.name)
    .join(" › ");
}

/**
 * The type ref of an attribute: a built-in type name, or the qualified ref of a DataType.
 *
 * @param {ModelAttribute} entry - The attribute.
 * @returns {string} The type ref.
 */
export function getTypeRef(entry: ModelAttribute): string {
  const typeId: string = entry.attribute.typeId;

  if (BUILTIN_TYPES.includes(typeId)) {
    return typeId;
  } else {
    return qualify(typeId, modelIdOf(entry.ownerRef));
  }
}

/**
 * The value type of an attribute (of a single value, for lists the item type).
 * A String data type with a `date` or `date-time` format constraint (RAMEN's `Date`/`DateTime` or a project's own)
 * is `Date`/`DateTime`, any other data type its base type.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute} entry - The attribute.
 * @returns {AttributeValueType} The value type. Unknown data types are treated as `String`.
 */
export function getValueType(context: ModelContext, entry: ModelAttribute): AttributeValueType {
  const typeRef: string = getTypeRef(entry);

  if (BUILTIN_TYPES.includes(typeRef)) {
    return typeRef as BuiltinType;
  }

  const dataType: DataType | undefined = context.model.getDataType(typeRef);

  if (!dataType) {
    return "String";
  }

  if (dataType.baseType === "String") {
    return formatValueType(dataType) ?? dataType.baseType;
  }

  return dataType.baseType;
}

/**
 * Whether a node type is one of the target types or refines one of them.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} nodeRef - Qualified ref of the node type.
 * @param {string[]} targetRefs - Qualified refs of the target types, e.g. from {@linkcode getReferenceTargetRefs}.
 * @returns {boolean} `true` if the node type's lineage contains a target type.
 */
export function isAllowedTarget(context: ModelContext, nodeRef: string, targetRefs: string[]): boolean {
  return context.model.getNodeLineage(nodeRef).some((item) => targetRefs.includes(`${item.modelId}:${item.nodeId}`));
}

/**
 * Whether the user can edit an attribute.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute} entry - The attribute.
 * @returns {boolean} `false` if it is read-only in the model or a system attribute, otherwise `true`.
 */
export function isEditable(context: ModelContext, entry: ModelAttribute): boolean {
  return entry.attribute.isReadOnly !== true && !isSystemAttribute(context, entry);
}

/**
 * Whether a value counts as missing in a form: nothing, a blank text or an empty list. RAMEN core only treats
 * `undefined` as missing, so form values are normalized with this before they are validated.
 *
 * @param {unknown} value - The value of an input.
 * @returns {boolean} `true` if the value is missing.
 */
export function isEmptyValue(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim().length === 0) ||
    (Array.isArray(value) && value.length === 0)
  );
}

/**
 * Whether an attribute holds a list of values, from the upper bound of its cardinality.
 *
 * @param {ModelAttribute} entry - The attribute.
 * @returns {boolean} `true` if more than one value is allowed (`-1` = unbounded).
 */
export function isList(entry: ModelAttribute): boolean {
  const { upperBound } = entry.attribute.bounds;

  return upperBound === -1 || upperBound > 1;
}

/**
 * Whether an attribute is one the software relies on, so it can't be mapped to a system attribute: declared by a RAMEN
 * base node (e.g. `label`, `type`, `selector`), or the body of a Content refinement (see {@linkcode MEDIUM_ATTRIBUTES}).
 * The same name declared elsewhere (e.g. `label` of an annotation shape) is not protected.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute} entry - The attribute.
 * @returns {boolean} `true` if it is protected.
 */
export function isProtectedAttribute(context: ModelContext, entry: ModelAttribute): boolean {
  if (BASE_NODE_REFS.includes(entry.ownerRef)) {
    return true;
  }

  // Annotation shapes have no medium (and no lineage)
  if (!context.model.getNode(entry.ownerRef)) {
    return false;
  }

  const medium: ContentMedium | undefined = getContentMedium(context, entry.ownerRef);

  return medium !== undefined && MEDIUM_ATTRIBUTES[medium] === entry.attribute.name;
}

/**
 * Whether an attribute must have a value, from the lower bound of its cardinality.
 *
 * @param {ModelAttribute} entry - The attribute.
 * @returns {boolean} `true` if at least one value is required.
 */
export function isRequired(entry: ModelAttribute): boolean {
  return entry.attribute.bounds.lowerBound >= 1;
}

/**
 * Whether an attribute is mapped to a system attribute (`attributes[<ref>].system`), which only the server sets.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute} entry - The attribute.
 * @returns {boolean} `true` if it is mapped.
 */
export function isSystemAttribute(context: ModelContext, entry: ModelAttribute): boolean {
  return getAttributeConfig(context, entry)?.system !== undefined;
}

/**
 * Whether an attribute is shown to the user.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute} entry - The attribute.
 * @returns {boolean} `false` if it is configured with `hidden: true`, otherwise `true`.
 */
export function isVisible(context: ModelContext, entry: ModelAttribute): boolean {
  return getAttributeConfig(context, entry)?.hidden !== true;
}

/**
 * The lineage of a node type as qualified refs, from the node type itself up to its RAMEN base node (the reverse of
 * `getNodeLineage`). Used to try the most specific declarations first, e.g. in {@linkcode resolveRelationRef}.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} nodeRef - Qualified ref of the node type.
 * @returns {string[]} The qualified refs, most specific first, the RAMEN base node last.
 */
function lineageRefsOf(context: ModelContext, nodeRef: string): string[] {
  return context.model
    .getNodeLineage(nodeRef)
    .map((item) => `${item.modelId}:${item.nodeId}`)
    .reverse();
}

/**
 * The model ID of a qualified ref, i.e. the part before the colon.
 *
 * @param {string} qualifiedRef - A qualified ref (`<modelId>:<id>`).
 * @returns {string} The model ID.
 * @throws {Error} If the ref isn't qualified.
 */
function modelIdOf(qualifiedRef: string): string {
  return ModelRef.splitQualified(qualifiedRef).modelId;
}

/** The name of a node for problem messages, the ref if it is unknown */
function nodeNameOf(context: ModelContext, nodeRef: string): string {
  return context.model.getNode(nodeRef)?.name ?? nodeRef;
}

/**
 * The id of the project model, from the RamenFile. Not `context.model.getModel().id`: `getModel()` deep-copies the
 * whole model.
 */
function projectModelIdOf(context: ModelContext): string {
  return context.config.model.id;
}

/**
 * Qualifies a local ref (without model prefix) with the model of the element that holds it.
 *
 * @param {string} ref - A local or qualified ref.
 * @param {string} contextModelId - The model of the element that holds the ref.
 * @returns {string} The qualified ref (`<modelId>:<id>`).
 */
export function qualify(ref: string, contextModelId: string): string {
  if (ModelRef.isQualified(ref)) {
    return ref;
  } else {
    return ModelRef.qualify(contextModelId, ref);
  }
}

/**
 * Whether an annotation shape may refer to an Entity, from the targets of its outgoing relation rules.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAnnotationShape} shape - The annotation shape.
 * @returns {boolean} `true` if one of its outgoing relations leads to an Entity.
 */
export function refersToEntities(context: ModelContext, shape: ModelAnnotationShape): boolean {
  return shape.relations
    .filter((rule) => rule.direction === "outgoing")
    .flatMap((rule) => rule.relationIds.map((relationId) => qualify(relationId, shape.modelId)))
    .some((relationRef) => {
      const relation: Relation | undefined = context.model.getRelation(relationRef);

      return (
        relation !== undefined &&
        getBaseNodeRef(context, qualify(relation.to.nodeId, modelIdOf(relationRef))) === BASE_NODE_REF.Entity
      );
    });
}

/** Qualified refs of all relation definitions a relation definition refines, directly or indirectly */
function relationSuperRefsOf(context: ModelContext, ref: string, seen = new Set<string>()): Set<string> {
  const relation: Relation | undefined = context.model.getRelation(ref);

  if (!relation) {
    return seen;
  }

  for (const superRef of relation.superTypes.map((superType) => qualify(superType, modelIdOf(ref)))) {
    if (!seen.has(superRef)) {
      seen.add(superRef);
      relationSuperRefsOf(context, superRef, seen);
    }
  }

  return seen;
}

/**
 * Whether nodes of a type must be part of a Collection: a `PART_OF` relation from the type or a type it refines
 * requires at least one parent (lower bound of `to` above 0).
 *
 * @param {ModelContext} context - The model context.
 * @param {string} nodeRef - Qualified ref of the node type.
 * @returns {boolean} `true` if a node of the type can't be created at the top level.
 */
export function requiresParent(context: ModelContext, nodeRef: string): boolean {
  const lineageRefs = new Set<string>(lineageRefsOf(context, nodeRef));

  return context.config.model.relations.some(
    (relation) =>
      relation.name === "PART_OF" &&
      relation.to.bounds.lowerBound > 0 &&
      lineageRefs.has(qualify(relation.from.nodeId, relation.modelId)),
  );
}

/**
 * Whether an annotation shape requires at least one reference (a `REFERS_TO` rule with a lower bound above 0).
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAnnotationShape} shape - The annotation shape.
 * @returns {boolean} `true` if an annotation of the shape is incomplete without references.
 */
export function requiresReferences(context: ModelContext, shape: ModelAnnotationShape): boolean {
  return getReferenceRules(context, shape).some((rule) => rule.bounds.lowerBound > 0);
}

/**
 * Resolves the stored labels of a node to its classifier: the most specific of the node types the labels name. Labels
 * that name no node type (e.g. leftovers of an import) are ignored.
 *
 * @param {ModelContext} context - The model context.
 * @param {string[]} nodeLabels - The labels of the node in the database.
 * @returns {RefResolution} The qualified ref of the classifier, or `null` if no label names a node type, or the labels
 *   name node types on separate branches.
 */
export function resolveClassifierRef(context: ModelContext, nodeLabels: string[]): RefResolution {
  const candidateRefs: string[] = context.config.model.classifiers
    .filter((classifier): classifier is Node & { modelId: string } => classifier.kind === "Node")
    .filter((node) => nodeLabels.includes(node.name))
    .map((node) => `${node.modelId}:${node.id}`);

  if (candidateRefs.length === 0) {
    return { ref: null, problem: `No node type matches the labels ${nodeLabels.join(", ")}` };
  }

  const mostSpecific = context.model.getAdvisor().getMostSpecificNode(projectModelIdOf(context), candidateRefs);

  if (mostSpecific) {
    return { ref: `${mostSpecific.modelId}:${mostSpecific.nodeId}` };
  } else {
    return { ref: null, problem: `The labels ${nodeLabels.join(", ")} name node types on separate branches` };
  }
}

/**
 * The relation definition declared between two classifiers for a relationship type: among the definitions between
 * exactly these classifiers with the type as name, the most specific one (e.g. `HAS_ANNOTATION` Text → Annotation rather
 * than RAMEN's Content → Annotation, which it refines).
 *
 * @param {ModelContext} context - The model context.
 * @param {string} fromRef - Classifier ref of the start node.
 * @param {string} type - The relationship type in the database (`HAS_ANNOTATION`, `REFERS_TO`, `PART_OF`).
 * @param {string} toRef - Classifier ref of the end node.
 * @returns {RefResolution} The qualified ref of the relation definition, or `null` if none or several unrelated ones
 *   match.
 */
export function resolveDeclaredRelationRef(context: ModelContext, fromRef: string, type: string, toRef: string): RefResolution {
  const modelId: string = projectModelIdOf(context);
  const candidateRefs: string[] = [
    ...new Set(
      context.model
        .getAdvisor()
        .getRelations(modelId, fromRef, toRef)
        .map((selection) => qualify(selection.ref, modelId))
        .filter((ref) => context.model.getRelation(ref)?.name === type),
    ),
  ];
  const mostSpecificRefs: string[] = candidateRefs.filter((ref) => {
    const superRefs: Set<string> = relationSuperRefsOf(context, ref);

    return candidateRefs.every((other) => other === ref || superRefs.has(other));
  });
  const description: string = `${type} from ${nodeNameOf(context, fromRef)} to ${nodeNameOf(context, toRef)}`;

  if (mostSpecificRefs.length === 1) {
    return { ref: mostSpecificRefs[0] };
  } else if (candidateRefs.length === 0) {
    return { ref: null, problem: `No relation ${description} is allowed` };
  } else {
    return { ref: null, problem: `Several relations ${description} are allowed: ${candidateRefs.join(", ")}` };
  }
}

/**
 * Resolves a relationship to its relation definition: the one declared between the classifiers of its ends, else the
 * first one declared between their ancestors (most specific first, RAMEN base nodes last), which refinements inherit.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} fromRef - Classifier ref of the start node.
 * @param {string} type - The relationship type in the database (`HAS_ANNOTATION`, `REFERS_TO`, `PART_OF`).
 * @param {string} toRef - Classifier ref of the end node.
 * @returns {RefResolution} The qualified ref of the relation definition, or `null` with the problem of the declared
 *   lookup.
 */
export function resolveRelationRef(context: ModelContext, fromRef: string, type: string, toRef: string): RefResolution {
  const resolution: RefResolution = resolveDeclaredRelationRef(context, fromRef, type, toRef);

  if (resolution.ref) {
    return resolution;
  }

  for (const ancestorFromRef of lineageRefsOf(context, fromRef)) {
    for (const ancestorToRef of lineageRefsOf(context, toRef)) {
      if (ancestorFromRef !== fromRef || ancestorToRef !== toRef) {
        const ancestorResolution: RefResolution = resolveDeclaredRelationRef(context, ancestorFromRef, type, ancestorToRef);

        if (ancestorResolution.ref) {
          return ancestorResolution;
        }
      }
    }
  }

  return resolution;
}

/**
 * Resolves the stored `type` of an annotation to its annotation shape, among the shapes its carrier may have. The
 * carrier decides the family, since stored annotations only have the `Annotation` label: a `commentary` on a text and
 * a `commentary` on an annotation are different shapes.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} carrierRef - Classifier ref of the node that has the annotation: a Content or Collection, or for
 *   annotations on annotations the family of the annotated annotation.
 * @param {string} type - The `type` of the annotation in the database.
 * @returns {RefResolution} The qualified ref of the shape, or `null` if the carrier may have no shape or several shapes
 *   of that type. The annotation's own classifier is the shape's family, see {@linkcode familyRefOf}.
 */
export function resolveShapeRef(context: ModelContext, carrierRef: string, type: string): RefResolution {
  const matchingRefs: string[] = [
    ...new Set(
      getShapesForNode(context, carrierRef)
        .filter((shape) => shape.type === type)
        .map(shapeRefOf),
    ),
  ];

  if (matchingRefs.length === 1) {
    return { ref: matchingRefs[0] };
  } else if (matchingRefs.length === 0) {
    return { ref: null, problem: `No annotation type "${type}" is allowed on ${nodeNameOf(context, carrierRef)}` };
  } else {
    return {
      ref: null,
      problem: `Several annotation types "${type}" are allowed on ${nodeNameOf(context, carrierRef)}: ${matchingRefs.join(", ")}`,
    };
  }
}

/**
 * The qualified ref of an annotation shape. The counterpart of {@linkcode findShape}.
 *
 * @param {ModelAnnotationShape} shape - The annotation shape.
 * @returns {string} `<modelId>:<id>` of the shape.
 */
export function shapeRefOf(shape: ModelAnnotationShape): string {
  return `${shape.modelId}:${shape.id}`;
}

/**
 * Validates a value of an attribute with RAMEN core: cardinality, data type, literals and the model's constraints.
 * Missing values (see {@linkcode isEmptyValue}) are only an error for required attributes. System attributes are
 * always valid: the server sets them, so the user can't fix them and they must not block forms or saves.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute} entry - The attribute (of a node, or of an annotation shape).
 * @param {unknown} value - The value to check.
 * @returns {string[]} The error messages, empty if the value is valid.
 * @throws {ConfigValidationError} If RAMEN core doesn't know the attribute on the node or shape (a broken config).
 */
export function validateValue(context: ModelContext, entry: ModelAttribute, value: unknown): string[] {
  if (isSystemAttribute(context, entry)) {
    return [];
  }

  return valueErrorsOf(context, entry, isEmptyValue(value) ? undefined : value).map((diagnostic) => diagnostic.message);
}

/**
 * Validates a value of an attribute with RAMEN core, as given (not normalized like in {@linkcode validateValue}).
 * Annotation shape properties are validated against their shape, node attributes against their node.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute} entry - The attribute (of a node, or of an annotation shape).
 * @param {unknown} value - The value to check.
 * @returns {Diagnostic[]} The errors (no warnings). An error about a list item has the path `/value/<index>`.
 * @throws {ConfigValidationError} If RAMEN core doesn't know the attribute on the node or shape (a broken config).
 */
function valueErrorsOf(context: ModelContext, entry: ModelAttribute, value: unknown): Diagnostic[] {
  const shape: ModelAnnotationShape | undefined = findShape(context, entry.ownerRef);

  try {
    const result = shape
      ? context.model.validateAnnotationValue(
          familyRefOf(shape),
          shape.type,
          entry.attribute.name,
          value,
          DATA_VALIDATION_OPTIONS,
        )
      : context.model.validateAttributeValue(entry.ownerRef, entry.attribute.name, value, DATA_VALIDATION_OPTIONS);

    return result.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  } catch (error: unknown) {
    const message: string = error instanceof Error ? error.message : String(error);

    throw new ConfigValidationError(
      [
        {
          severity: "problem",
          path: "",
          message: `The attribute "${entry.attribute.name}" can not be validated: ${message}`,
          ref: entry.ownerRef,
        },
      ],
      { cause: error },
    );
  }
}
