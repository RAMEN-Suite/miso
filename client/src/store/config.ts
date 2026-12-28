import { computed, readonly, shallowRef } from "vue";
import {
  AnnotationNode,
  BaseNodeProperties,
  CollectionNode,
  ContentNode,
  EntityNode,
  ModelAnnotationShape,
  ModelAttribute,
  ModelContext,
  NativeType,
  Node,
  NodeTypeOption,
} from "../models/types";
import { createConfigLookups, type TextConfigLookups } from "../editors/text/src/config/lookups";
import { initializeNodeIcons } from "../config/icons";
import { formatFinding, type ParsedMisoConfig } from "../schemas/misoConfig.schema";
import { collectConfigWarnings } from "../utils/helper/configChecks";
import { BASE_NODE_REF } from "../config/ramen";
import {
  canBePartOf,
  createModelContext,
  getClassifierRef,
  getNodeAttributes,
  getNodeTypeOption,
  getRefinements,
  getShapeConfig,
  getShapeProperties,
  getShapesForNode,
  isRequired,
  isSystemAttribute,
  getMissingReferences,
  getReferenceTargetRefs,
  isAllowedTarget,
  type MissingReference,
  refersToEntities,
  requiresReferences,
  shapeRefOf,
} from "../utils/helper/modelHelper";

/** The annotation shapes a text editor offers for one Content type, by where they appear */
export interface TextEditorShapes {
  /** All shapes the Content type may carry */
  all: ModelAnnotationShape[];
  /** The shapes of the Document tab (mapped and extent `blocks`), sorted by type */
  structure: ModelAnnotationShape[];
  /** The inline shapes of the Annotations tab by group, each group sorted by type */
  inlineByGroup: Record<string, ModelAnnotationShape[]>;
  /** Whether an inline shape has a configured group: only then the Annotations tab and the filter show groups */
  hasGroups: boolean;
  /** The shape ref per configured shortcut in keymap notation, e.g. `Mod-Shift-e`; the last one wins on duplicates */
  shortcuts: Record<string, string>;
}

/** Group for annotation types without a configured `group`.*/
const DEFAULT_ANNOTATION_GROUP = "other" as const;

/**
 * The model of the Miso config and its settings, read by the model lookups. Not deeply reactive: it
 * doesn't change after the initialization, and the RAMEN core model is a class instance.
 */
const modelContext = shallowRef<ModelContext>();
const isInitialized = computed<boolean>(() => modelContext.value !== undefined);

/** What the text editor reads from the config, also used by the host. Built on initialization. */
const textLookups = shallowRef<TextConfigLookups>();

/**
 * The annotation shapes a node may carry, from its classifier (inherited ones included, see `getShapesForNode`).
 *
 * @param {ModelContext} context - The model context.
 * @param {Node<BaseNodeProperties>} node - The node.
 * @returns {ModelAnnotationShape[]} The shapes, each once; none if the node's classifier can't be resolved.
 */
function carriedShapesOf(context: ModelContext, node: Node<BaseNodeProperties>): ModelAnnotationShape[] {
  const classifierRef: string | null = getClassifierRef(context, node);

  return classifierRef ? getShapesForNode(context, classifierRef) : [];
}

/**
 * Groups annotation shapes by their configured `group`, those without one under {@linkcode DEFAULT_ANNOTATION_GROUP}.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAnnotationShape[]} shapes - The annotation shapes.
 * @return {Record<string, ModelAnnotationShape[]>} The annotation shapes by group, each sorted by type.
 */
function groupInlineShapes(context: ModelContext, shapes: ModelAnnotationShape[]): Record<string, ModelAnnotationShape[]> {
  const grouped: Record<string, ModelAnnotationShape[]> = {};

  for (const shape of sortByType(shapes)) {
    const group: string = getShapeConfig(context, shape)?.group ?? DEFAULT_ANNOTATION_GROUP;

    grouped[group] = [...(grouped[group] ?? []), shape];
  }

  return grouped;
}

/**
 * Sorts annotation shapes alphabetically by their type.
 *
 * @param {ModelAnnotationShape[]} shapes - The annotation shapes.
 * @returns {ModelAnnotationShape[]} A sorted copy.
 */
function sortByType(shapes: ModelAnnotationShape[]): ModelAnnotationShape[] {
  return shapes.toSorted((a, b) => a.type.localeCompare(b.type));
}

/**
 * Store for making the Miso config available to all components. When the app is mounted, the store is
 * initialized with the fetched Miso config. Model questions are answered by RAMEN core, the config of model elements
 * comes from `elements` and `editors.text.mappings`.
 *
 * Nodes are looked up by their classifier (`classifierRef`, see {@link getClassifierRef}), annotations by their
 * annotation shape (`shapeRef`, see {@link getAnnotationShape}). The `type` of an annotation is only its stored value.
 */
export function useConfigStore() {
  /**
   * Checks if an annotation type has constraints such as required properties (system attributes aside, the server sets
   * them), required references, or references to entities.
   *
   * Used when the user clicks on an annotation button: with constraints, the annotation is created through the modal,
   * which only lets it through once it fulfils them.
   *
   * @param {ModelAnnotationShape} shape The annotation shape to check.
   * @returns {boolean} True if the annotation type has constraints.
   */
  function annotationHasConstraints(shape: ModelAnnotationShape): boolean {
    if (getShapeProperties(shape).some((entry) => isRequired(entry) && !isSystemAttribute(getModelContext(), entry))) {
      return true;
    }

    return requiresReferences(getModelContext(), shape) || refersToEntities(getModelContext(), shape);
  }

  /**
   * The required references an annotation is still missing, from the `REFERS_TO` rules of its annotation type.
   *
   * @param {AnnotationNode} annotation - The annotation.
   * @param {Node<BaseNodeProperties>[]} references - The nodes it currently refers to.
   * @returns {MissingReference[]} The unfulfilled rules, empty if complete or if the annotation type can't be resolved.
   */
  function getMissingAnnotationReferences(
    annotation: AnnotationNode,
    references: Node<BaseNodeProperties>[],
  ): MissingReference[] {
    const context: ModelContext = getModelContext();
    const shape: ModelAnnotationShape | undefined = getAnnotationShape(annotation);

    if (!shape) {
      return [];
    }

    const referencedRefs: string[] = references.flatMap((node) => getClassifierRef(context, node) ?? []);

    return getMissingReferences(context, shape, referencedRefs);
  }

  /**
   * Retrieves the classifier refs of the node types listed in the hierarchy: the refinements of Collection and Content.
   * Empty before the config is loaded.
   *
   * @return {string[]} The qualified refs.
   */
  function getHierarchyClassifierRefs(): string[] {
    const context: ModelContext | undefined = modelContext.value;

    if (!context) {
      return [];
    }

    return [BASE_NODE_REF.Collection, BASE_NODE_REF.Content].flatMap((baseNodeRef) =>
      getRefinements(context, baseNodeRef).map(({ ref }) => ref),
    );
  }

  /**
   * Retrieves the node types new nodes of a base node can be created with: its refinements, sorted by name. With a
   * parent, only the types with a `PART_OF` declared to that parent's type, not those allowed through RAMEN's base
   * relation only.
   *
   * @param {string} baseNodeRef - One of `BASE_NODE_REF`.
   * @param {string | null} [partOfRef] - Classifier ref of the parent Collection. All refinements if omitted or `null`
   *   (top level, or a parent whose type can't be resolved).
   * @return {NodeTypeOption[]} The node types.
   */
  function getNodeTypeOptions(baseNodeRef: string, partOfRef: string | null = null): NodeTypeOption[] {
    const context: ModelContext = getModelContext();

    return getRefinements(context, baseNodeRef)
      .filter(({ ref }) => !partOfRef || canBePartOf(context, ref, partOfRef))
      .map(({ ref }) => getNodeTypeOption(context, ref))
      .toSorted((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Retrieves the node types of a base node an annotation may (still) refer to: the refinements that are or refine a
   * target of its annotation type's `REFERS_TO` rules whose upper bound isn't reached yet, sorted by name.
   *
   * @param {string} baseNodeRef - One of `BASE_NODE_REF` (Collection, Content or Entity).
   * @param {AnnotationNode} annotation - The annotation. If its annotation type can't be resolved, all refinements.
   * @param {string[]} [referencedRefs] - Classifier refs of the nodes the annotation already refers to, one per
   *   reference, see `getReferenceTargetRefs`.
   * @return {NodeTypeOption[]} The node types.
   */
  function getReferenceTypeOptions(
    baseNodeRef: string,
    annotation: AnnotationNode,
    referencedRefs: string[] = [],
  ): NodeTypeOption[] {
    const context: ModelContext = getModelContext();
    const shape: ModelAnnotationShape | undefined = getAnnotationShape(annotation);

    if (!shape) {
      return getNodeTypeOptions(baseNodeRef);
    }

    const targetRefs: string[] = getReferenceTargetRefs(context, shape, referencedRefs);

    return getRefinements(context, baseNodeRef)
      .filter(({ ref }) => isAllowedTarget(context, ref, targetRefs))
      .map(({ ref }) => getNodeTypeOption(context, ref))
      .toSorted((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Returns the model context for the model lookups. Only call this from code that runs after
   * {@linkcode initializeConfig}.
   *
   * @returns {ModelContext} The model of the Miso config and its settings.
   * @throws {Error} If the config has not been loaded yet.
   */
  function getModelContext(): ModelContext {
    if (!modelContext.value) {
      throw new Error("Config is not initialized");
    }

    return modelContext.value;
  }

  /**
   * Returns the attributes of a Collection, own and inherited, from its classifier. A Collection whose labels can't be
   * resolved gets the attributes of the RAMEN Collection node.
   *
   * @param {CollectionNode} collection - The Collection.
   * @returns {ModelAttribute[]} The attributes, most general first, without identity attributes like `uuid`.
   */
  function getCollectionAttributes(collection: CollectionNode): ModelAttribute[] {
    const context: ModelContext = getModelContext();

    return getNodeAttributes(context, getClassifierRef(context, collection) ?? BASE_NODE_REF.Collection);
  }

  /**
   * Returns the attributes of a Content, own and inherited, from its classifier. A Content whose labels can't be
   * resolved gets the attributes of the RAMEN Content node.
   *
   * @param {ContentNode} content - The Content.
   * @returns {ModelAttribute[]} The attributes, most general first, without identity attributes like `uuid`.
   */
  function getContentAttributes(content: ContentNode): ModelAttribute[] {
    const context: ModelContext = getModelContext();

    return getNodeAttributes(context, getClassifierRef(context, content) ?? BASE_NODE_REF.Content);
  }

  /**
   * Returns the attributes of an Entity, own and inherited, from its classifier. An Entity whose labels can't be
   * resolved gets the attributes of the RAMEN Entity node.
   *
   * @param {EntityNode} entity - The Entity.
   * @returns {ModelAttribute[]} The attributes, most general first, without identity attributes like `uuid`.
   */
  function getEntityAttributes(entity: EntityNode): ModelAttribute[] {
    const context: ModelContext = getModelContext();

    return getNodeAttributes(context, getClassifierRef(context, entity) ?? BASE_NODE_REF.Entity);
  }

  /**
   * Returns the attributes of all Collection types, each name once (the first declaration wins). Used for filters and
   * sorting across types. With a parent, only the attributes of the Collection types allowed `PART_OF` it (see
   * {@linkcode getNodeTypeOptions}); the base Collection's attributes are always included.
   *
   * @param {string | null} [partOfRef] - Classifier ref of the parent Collection. All Collection types if omitted or
   *   `null`.
   * @returns {ModelAttribute[]} The attributes, without identity attributes like `uuid`.
   */
  function getAllCollectionAttributes(partOfRef: string | null = null): ModelAttribute[] {
    const context: ModelContext = getModelContext();
    const all: ModelAttribute[] = [
      ...getNodeAttributes(context, BASE_NODE_REF.Collection),
      ...getNodeTypeOptions(BASE_NODE_REF.Collection, partOfRef).flatMap(({ classifierRef }) =>
        getNodeAttributes(context, classifierRef, true),
      ),
    ];

    return all.filter((entry, position) => all.findIndex((other) => other.attribute.name === entry.attribute.name) === position);
  }

  /**
   * Returns the attributes of all Entity types, each name once (the first declaration wins). Used for sorting across
   * types.
   *
   * @returns {ModelAttribute[]} The attributes, without identity attributes like `uuid`.
   */
  function getAllEntityAttributes(): ModelAttribute[] {
    const context: ModelContext = getModelContext();
    const all: ModelAttribute[] = [
      ...getNodeAttributes(context, BASE_NODE_REF.Entity),
      ...getNodeTypeOptions(BASE_NODE_REF.Entity).flatMap(({ classifierRef }) => getNodeAttributes(context, classifierRef, true)),
    ];

    return all.filter((entry, position) => all.findIndex((other) => other.attribute.name === entry.attribute.name) === position);
  }

  /**
   * Returns the annotation shape of an annotation, from its `shapeRef`, see {@linkcode TextConfigLookups.getAnnotationShape}.
   *
   * @param {Pick<AnnotationNode, "shapeRef">} annotation - The annotation, also as a node of an edit graph.
   * @returns {ModelAnnotationShape | undefined} The shape, `undefined` without one or for an unknown ref.
   */
  function getAnnotationShape(annotation: Pick<AnnotationNode, "shapeRef">): ModelAnnotationShape | undefined {
    return getTextLookups().getAnnotationShape(annotation);
  }

  /**
   * Returns the properties of an annotation's shape (without the shared ones like `uuid`).
   *
   * @param {AnnotationNode} annotation - The annotation.
   * @returns {ModelAttribute[]} The properties, empty if the annotation has no shape.
   */
  function getAnnotationProperties(annotation: AnnotationNode): ModelAttribute[] {
    const shape: ModelAnnotationShape | undefined = getAnnotationShape(annotation);

    return shape ? getShapeProperties(shape) : [];
  }

  /**
   * Returns the annotation shapes a node may carry, from its classifier (inherited ones included).
   *
   * @param {Node<BaseNodeProperties>} node - The node, e.g. a Collection.
   * @returns {ModelAnnotationShape[]} The shapes, each once; none if the node's classifier can't be resolved.
   */
  function getCarriedAnnotationShapes(node: Node<BaseNodeProperties>): ModelAnnotationShape[] {
    return carriedShapesOf(getModelContext(), node);
  }

  /**
   * Returns what the text editor reads from the config, see {@linkcode createConfigLookups}. Only call this from code
   * that runs after {@linkcode initializeConfig}.
   *
   * @returns {TextConfigLookups} The lookups over the loaded config.
   * @throws {Error} If the config has not been loaded yet.
   */
  function getTextLookups(): TextConfigLookups {
    if (!textLookups.value) {
      throw new Error("Config is not initialized");
    }

    return textLookups.value;
  }

  /**
   * Initializes the store with the Miso config and logs the warnings of its checks.
   *
   * @param {ParsedMisoConfig} parsed - The validated Miso config, its imported model and the warnings of its checks.
   * @return {void} This function does not return anything.
   */
  function initializeConfig(parsed: ParsedMisoConfig): void {
    const context: ModelContext = createModelContext(parsed.config, parsed.model);

    parsed.warnings.forEach((warning) => console.warn(`Miso config: ${warning}`));
    collectConfigWarnings(context).forEach((finding) => console.warn(`Miso config: ${formatFinding(finding)}`));
    modelContext.value = context;
    textLookups.value = createConfigLookups(context);

    initializeNodeIcons(context);
  }

  /**
   * Returns the annotation shapes a text editor offers for a Content type: buttons, shortcuts and filter options.
   *
   * @param {string | null} contentTypeRef - The classifier ref of the Content type, `null` if it can't be resolved.
   * @returns {TextEditorShapes} The shapes, empty without a Content type.
   */
  function getTextEditorShapes(contentTypeRef: string | null): TextEditorShapes {
    const context: ModelContext = getModelContext();
    const all: ModelAnnotationShape[] = contentTypeRef ? getShapesForNode(context, contentTypeRef) : [];
    const inlineByGroup: Record<string, ModelAnnotationShape[]> = groupInlineShapes(
      context,
      all.filter((shape) => getTextLookups().getAnnotationRepresentation(shape) === "inline"),
    );
    const shortcuts: Record<string, string> = {};

    for (const shape of all) {
      const shortcut: string | undefined = getShapeConfig(context, shape)?.controls?.shortcut;

      if (shortcut) {
        shortcuts[shortcut] = shapeRefOf(shape);
      }
    }

    return {
      all,
      structure: sortByType(all.filter((shape) => getTextLookups().getAnnotationRepresentation(shape) !== "inline")),
      inlineByGroup,
      hasGroups: Object.keys(inlineByGroup).some((group) => group !== DEFAULT_ANNOTATION_GROUP),
      shortcuts,
    };
  }

  return {
    annotationHasConstraints,
    getAllCollectionAttributes,
    getAllEntityAttributes,
    getAnnotationExtent: (shape: ModelAnnotationShape) => getTextLookups().getAnnotationExtent(shape),
    getAnnotationRepresentation: (shape: ModelAnnotationShape) => getTextLookups().getAnnotationRepresentation(shape),
    getAnnotationNodeProperties: (annotation: AnnotationNode) => getTextLookups().getAnnotationNodeProperties(annotation),
    getAnnotationProperties,
    getAnnotationShape,
    getCarriedAnnotationShapes,
    getCollectionAttributes,
    getContentAttributes,
    getEditorOwnedProperties: (native: NativeType) => getTextLookups().getEditorOwnedProperties(native),
    getEntityAttributes,
    getModelContext,
    getHierarchyClassifierRefs,
    getNativeShapes: () => getTextLookups().getNativeShapes(),
    getNativeType: (shape: ModelAnnotationShape) => getTextLookups().getNativeType(shape),
    getNodeTypeOptions,
    getReferenceTypeOptions,
    getMissingAnnotationReferences,
    getPriority: (shape: ModelAnnotationShape) => getTextLookups().getPriority(shape),
    getShapeOfNative: (native: NativeType) => getTextLookups().getShapeOfNative(native),
    getTextEditorShapes,
    initializeConfig,
    isInitialized: readonly(isInitialized),
    isZeroPoint: (annotation: AnnotationNode) => getTextLookups().isZeroPoint(annotation),
  };
}
