import { IAnnotation } from "./IAnnotation.js";
import { ICollection } from "./ICollection.js";
import { IEntity } from "./IEntity.js";
import { IText } from "./IText.js";
import type { AnnotationShape, Attribute, Diagnostic, Node as RamenNode, Owned, RamenModel } from "@ramen-suite/core";
import type { IMisoConfig } from "./IMisoConfig.js";
import type { ProblemCode } from "../constants.js";
import type { FilterSpec, FilterTarget, HierarchyScope } from "../schemas/requestFormats.schema.js";

/** The model and the config every model lookup works on */
export interface ModelContext {
  /** The model, imported by RAMEN core */
  model: RamenModel;
  config: IMisoConfig;
}

/** An attribute of a node, or a property of an annotation shape, with the element that declares it */
export interface ModelAttribute {
  /** The attribute as declared in the model */
  attribute: Attribute;
  /** Qualified ref (`<modelId>:<id>`) of the declaring node or annotation shape */
  ownerRef: string;
}

/**
 * An annotation shape as listed in a RamenFile: with the `modelId` of the model level it is declared in, since the file
 * flattens all levels into one `annotations` list.
 */
export type ModelAnnotationShape = Owned<AnnotationShape>;

/** An element that declares attributes, as listed in a RamenFile: a node classifier or an annotation shape */
export type AttributeOwner = Owned<RamenNode> | ModelAnnotationShape;

/**
 * The model element a stored name (node labels, annotation `type`) resolves to: its qualified ref, or `null` and the
 * problem, so reads can report unresolvable data instead of failing.
 */
export type RefResolution = { ref: string; problem?: undefined } | { ref: null; problem: string };

/** Hash of a stored node, to detect changes since it was read */
export type Fingerprint = string;

/** A node in the element format: `uuid` inside `properties`, values by attribute name, the model refs next to them */
export interface ElementNode {
  /** What a write does with the node. Missing on reads. */
  status?: ElementNodeStatus;
  /** Qualified ref of the node's classifier, `null` if it couldn't be resolved */
  classifierRef: string | null;
  /** Annotations only: qualified ref of the annotation shape */
  shapeRef?: string | null;
  /** Reads only: the labels as stored. Writes derive them from `classifierRef`. */
  nodeLabels?: string[];
  properties: BaseNodeProperties & Record<string, unknown>;
  /** Sent back for `modified` and `deleted` nodes */
  fingerprint?: Fingerprint;
  /** Computed on reads, ignored by writes */
  meta?: ElementNodeMeta;
}

/** Facts about a node's place in the graph, not stored */
export interface ElementNodeMeta {
  /** Collections and Contents: the number of Collections the node is part of */
  parentCount?: number;
  /** Collections, Contents and Entities: the number of Annotations that refer to the node */
  referrerCount?: number;
}

/** A relation in the element format. Relations have no id of their own: they are identified by `from`, `relationRef` and `to`. */
export interface ElementRelation {
  /** What a write does with the relation (`added`/`removed`). Missing on reads. */
  status?: ElementRelationStatus;
  /** Qualified ref of the relation definition. `null` on reads if the stored relationship can't be resolved. */
  relationRef: string | null;
  /**
   * The relationship type as stored (`HAS_ANNOTATION`, `REFERS_TO`, `PART_OF`). Writes take it from `relationRef` and use
   * it only for removing a relation without one.
   */
  type: string;
  /** uuid of the start node */
  from: string;
  /** uuid of the end node */
  to: string;
}

/** Nodes and relations in the element format, as validated by `validateElements` */
export interface ElementGraph {
  nodes: ElementNode[];
  relations: ElementRelation[];
}

/** A read in the element format: the stored nodes and relations, and the problems of resolving them to the model */
export interface ElementResponse extends ElementGraph {
  diagnostics: ElementDiagnostic[];
}

/** The response of a hierarchy delete */
export interface DeleteResponse {
  /** uuids of the deleted Collections and Contents, including cascaded descendants */
  deleted: string[];
  /** The warnings of the validation, for the remaining neighbours of the deleted nodes */
  diagnostics: ElementDiagnostic[];
}

/** The response of a write: the findings of the validation and the annotations deleted as orphans */
export interface WriteResponse {
  /** The findings of the validation, for the touched nodes */
  diagnostics: ElementDiagnostic[];
  /** uuids of the annotations the write deleted because they had no carrier left */
  deletedOrphans: string[];
  /** The new fingerprints of the touched nodes that still exist, by uuid */
  fingerprints: Record<string, Fingerprint>;
  /** The touched Collections and Contents: the number of Collections each is part of now, by uuid */
  parentCounts: Record<string, number>;
  /** The time of the write (ISO 8601, UTC), as stamped into MODIFIED_AT and CREATED_AT */
  stampedAt: string;
}

/** The status of a node: what a write does with it, or `unchanged`. Unlinking is a status of the relation. */
export type ElementNodeStatus = "created" | "modified" | "deleted" | "unchanged";

/** The status of a relation: what a write does with it, or `unchanged` */
export type ElementRelationStatus = "added" | "removed" | "unchanged";

/** A validation finding, mapped back to the element it belongs to */
export interface ElementDiagnostic {
  severity: Diagnostic["severity"];
  /** RAMEN core's code, or a `MISO_` code for the app's own checks */
  code: string;
  message: string;
  /** uuid of the node the finding belongs to */
  uuid?: string;
  /** The relation the finding belongs to */
  relation?: Omit<ElementRelation, "status">;
  /** Name of the property the finding belongs to */
  attribute?: string;
}

/**
 * Something a config check found: a `problem` makes the config unusable, a `warning` doesn't.
 * Mirrors `ConfigFinding` in `client/src/schemas/misoConfig.schema.ts`; keep them in sync.
 */
export interface ConfigFinding {
  severity: "problem" | "warning";
  /** Where in the config, e.g. `elements.annotations["<ref>"] ("name")`; empty for the config as a whole */
  path: string;
  message: string;
  /** Qualified ref of the model element the finding concerns (an entry's element, a mapping's shape) */
  ref?: string;
  /** Attribute ref, for findings on an attribute entry */
  attributeRef?: string;
}

/** An original error behind an error response, without its stack. Mirrored in `client/src/models/types.ts`. */
export interface ProblemCause {
  name: string;
  /** The error's own code, e.g. a Neo4j status (`Neo.ClientError.Schema.ConstraintValidationFailed`) or `ENOENT` */
  code?: string;
  message: string;
}

/** The fields every error response has (RFC 9457 plus `code`, `requestId` and `causes`) */
interface ProblemBase {
  /** RFC 9457: URI of the error kind, `about:blank` until there is a page per `code` */
  type: string;
  /** RFC 9457: the HTTP reason phrase */
  title: string;
  /** RFC 9457: the HTTP status */
  status: number;
  /** RFC 9457: what went wrong in this occurrence */
  detail: string;
  /** RFC 9457: the request path */
  instance: string;
  /** Id of the request in the server log */
  requestId: string;
  /** The original errors, outermost first */
  causes?: ProblemCause[];
}

/**
 * The body of an error response (`application/problem+json`, RFC 9457). `issues` lists the independent problems with
 * the input; its entries depend on `code`. Mirrored in `client/src/models/types.ts`; keep them in sync.
 */
export type ProblemDetails =
  | (ProblemBase & { code: "config-invalid"; issues: ConfigFinding[] })
  | (ProblemBase & { code: "validation-failed"; issues?: ElementDiagnostic[]; field?: string })
  | (ProblemBase & { code: Exclude<ProblemCode, "config-invalid" | "validation-failed"> });

/** The settings of an element or attribute (its entry in `elements`). The server passes them through, the client validates them. */
export type ConfigBlock = Record<string, unknown> | undefined;

/** The medium of a Content type (`medium` of its `elements.classifiers` entry), which decides the selector type of its annotations */
export type ContentMedium = "text" | "image";

export type AnnotationNode = Node<IAnnotation>;

/** Base node labels in RAMEN */
export type BaseNodeLabel = "Annotation" | "Collection" | "Entity" | "Content";

export interface BaseNodeProperties {
  uuid: string;
}

export type CollectionNode = Node<ICollection>;

/** A parsed hierarchy listing request: which nodes to list, and how to filter/sort/paginate them. */
export interface HierarchyQuery {
  scope: HierarchyScope;
  filters: FilterSpec;
  /** What to order by (a certain property etc.) */
  sort: FilterTarget;
  order: "asc" | "desc";
  limit: number;
  cursor: string | null;
  /** The allowlist of properties used for filtering and sorting, derived from the model's attributes */
  properties: Map<string, ModelAttribute>;
}

// The filter, sort and scope types of hierarchy listings are derived from their request schemas
export type {
  FilterComparator,
  FilterCondition,
  FilterRule,
  FilterSpec,
  FilterTarget,
  HierarchyScope,
} from "../schemas/requestFormats.schema.js";

export type EntityNode = Node<IEntity>;

export interface FaviconResponse {
  contentType: string;
  data: Buffer;
}

export interface Node<T = AnnotationNode | CollectionNode | EntityNode | ContentNode> {
  properties: T;
  /** The labels as stored in the database */
  nodeLabels: string[];
  /**
   * Qualified ref of the node's classifier, resolved from the labels on reads (for annotations: the family of its
   * shape), see `toElementGraph`. `null` if the stored data can't be resolved. On writes, taken from the payload
   * (see `toNodeChanges`).
   */
  classifierRef?: string | null;
  /** Annotations only: qualified ref of the annotation shape, resolved from the carrier and `type` on reads */
  shapeRef?: string | null;
}

export interface PaginationData {
  limit: number;
  offset?: number | null;
  order: string;
  totalRecords: number;
  /** The opaque cursor of the next hierarchy page, `null` on the last one */
  nextCursor?: string | null;
}

export interface PaginationResult<T> {
  data: T;
  pagination: PaginationData;
}

export type ContentNode = Node<IText>;

/** The changes of a write, grouped by operation, as the write query takes them (see `buildSubgraphUpdateQuery`) */
export interface NodeUpdateObject {
  create: Node<object>[];
  /** `keep`: the CREATED_AT and CREATED_BY attributes, kept from the stored node */
  update: (Node<object> & { keep: string[] })[];
  delete: Node<object>[];
  /** Relationships by the name of their relation definition */
  remove: { type: string; startUuid: string; endUuid: string }[];
  attach: { type: string; startUuid: string; endUuid: string }[];
  /** Fingerprints of the updated and deleted nodes, by uuid */
  fingerprints: Map<string, Fingerprint>;
}
