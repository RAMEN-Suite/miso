import type {
  Annotation,
  BaseNodeProperties,
  BaseNodeLabel,
  EditGraph,
  EditNode,
  ElementNode,
  ElementRelation,
  ModelAnnotationShape,
  ModelContext,
  Node as DataNode,
  RefResolution,
} from "../../models/types";
import { BASE_NODE_REF, type RelationType } from "../../config/ramen";
import { familyRefOf, findShape, getBaseNodeLabel, getBaseNodeRef, getClassifierRef, resolveRelationRef } from "./modelHelper";
import { findNode } from "./editGraph";
import { type WritePayload, writePayloadSchema } from "../../schemas/requestFormats.schema";

/**
 * Converts the client's editing state into the flat write payload (`ElementGraph` with statuses): nodes with
 * `classifierRef`/`shapeRef`, relations with `relationRef`. {@linkcode toWritePayload} takes an `EditGraph`,
 * {@linkcode toContentSaveGraph} builds one from the text editor's annotations.
 *
 * @packageDocumentation
 */

/**
 * The refs of an annotation, from its `shapeRef`: the shape and its family as classifier. Annotations without a shape
 * get the RAMEN base node, so the write still goes through and the server reports them.
 *
 * @param {ModelContext} context - The model context.
 * @param {DataNode<BaseNodeProperties>} node - The annotation node.
 * @returns {Pick<ElementNode, "classifierRef" | "shapeRef">} The refs.
 */
function annotationRefsOf(
  context: ModelContext,
  node: DataNode<BaseNodeProperties>,
): { classifierRef: string; shapeRef: string | null } {
  const shape: ModelAnnotationShape | undefined = node.shapeRef ? findShape(context, node.shapeRef) : undefined;

  if (shape) {
    return { classifierRef: familyRefOf(shape), shapeRef: node.shapeRef ?? null };
  } else {
    return { classifierRef: BASE_NODE_REF.Annotation, shapeRef: null };
  }
}

/**
 * The relation definition of a relationship: the most specific one between the two classifiers, otherwise RAMEN's base
 * relation between their base nodes. The server writes the relationship by the definition's name and reports it if the
 * model doesn't allow it between these classifiers.
 *
 * @param {ModelContext} context - The model context.
 * @param {string} fromRef - Classifier ref of the start node.
 * @param {RelationType} type - The relationship type.
 * @param {string} toRef - Classifier ref of the end node.
 * @returns {string} The qualified ref of the relation definition.
 * @throws {Error} If not even the base nodes have such a relation.
 */
export function relationRefOf(context: ModelContext, fromRef: string, type: RelationType, toRef: string): string {
  const resolution: RefResolution = resolveRelationRef(context, fromRef, type, toRef);

  if (resolution.ref) {
    return resolution.ref;
  }

  const baseFromRef: string | undefined = getBaseNodeRef(context, fromRef);
  const baseToRef: string | undefined = getBaseNodeRef(context, toRef);
  const baseResolution: RefResolution | null =
    baseFromRef && baseToRef ? resolveRelationRef(context, baseFromRef, type, baseToRef) : null;

  if (baseResolution?.ref) {
    return baseResolution.ref;
  } else {
    throw new Error(resolution.problem);
  }
}

/**
 * The graph of a Content's save: the Content as `modified` and the text editor's annotations. The Content's annotations
 * get their refs from their shape, created ones a `HAS_ANNOTATION` relation from the Content.
 * A node in several annotations is taken once, a changed copy over an unchanged one.
 *
 * @param {ModelContext} context - The model context.
 * @param {DataNode<BaseNodeProperties>} content - The Content with its current text.
 * @param {Annotation[]} annotations - The annotations to save, deleted ones included.
 * @returns {EditGraph} The graph.
 */
export function toContentSaveGraph(
  context: ModelContext,
  content: DataNode<BaseNodeProperties>,
  annotations: Annotation[],
): EditGraph {
  const contentRef: string = getClassifierRef(context, content) ?? BASE_NODE_REF.Content;
  const graph: EditGraph = {
    nodes: [
      {
        status: "modified",
        classifierRef: contentRef,
        nodeLabels: [...content.nodeLabels],
        properties: content.properties as EditNode["properties"],
      },
    ],
    relations: [],
  };

  /** Adds a node, or replaces an unchanged copy of it with a changed one */
  function addNode(node: EditNode): void {
    const current: EditNode | undefined = findNode(graph, node.properties.uuid);

    if (!current) {
      graph.nodes.push(node);
    } else if (current.status === "unchanged" && node.status !== "unchanged") {
      graph.nodes[graph.nodes.indexOf(current)] = node;
    }
  }

  for (const annotation of annotations) {
    const refs = annotationRefsOf(context, annotation.node);

    addNode({
      status: annotation.status,
      ...refs,
      nodeLabels: [...annotation.node.nodeLabels],
      properties: annotation.node.properties,
    });

    if (annotation.status === "created") {
      graph.relations.push({
        status: "added",
        relationRef: relationRefOf(context, contentRef, "HAS_ANNOTATION", refs.classifierRef),
        type: "HAS_ANNOTATION",
        from: content.properties.uuid,
        to: annotation.node.properties.uuid,
      });
    }

    annotation.nodes.forEach(addNode);
    graph.relations.push(...annotation.relations);
  }

  return graph;
}

/**
 * The write payload of an {@linkcode EditGraph}: every node and relation that isn't `unchanged`, without stored labels.
 * Nodes without a resolved classifier get their RAMEN base node, so the server reports them.
 *
 * @param {ModelContext} context - The model context.
 * @param {EditGraph} graph - The editing state.
 * @returns {WritePayload} The nodes and relations to write, parsed with the server's request format.
 * @throws {Error} If a changed node has neither a classifier nor a base node label.
 * @throws {ZodError} If the payload doesn't match {@linkcode writePayloadSchema}, e.g. a node without uuid.
 */
export function toWritePayload(context: ModelContext, graph: EditGraph): WritePayload {
  const nodes: ElementNode[] = graph.nodes
    .filter((node) => node.status !== "unchanged")
    .map(({ nodeLabels, ...node }) => {
      if (node.classifierRef !== null) {
        return node;
      }

      const baseLabel: BaseNodeLabel | undefined = getBaseNodeLabel(context, { ...node, nodeLabels });

      if (!baseLabel) {
        throw new Error(`The node ${node.properties.uuid} has no RAMEN base node`);
      }

      return { ...node, classifierRef: BASE_NODE_REF[baseLabel] };
    });
  const relations: ElementRelation[] = graph.relations
    .filter((relation) => relation.status !== "unchanged")
    .map((relation) => ({ ...relation }));

  return writePayloadSchema.parse({ nodes, relations });
}
