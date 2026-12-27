/**
 * The only module through which the text editor uses code of the host app. Everything exported here is either part of
 * the RAMEN model and its configuration (to come from ramen-core) or has to be injected on construction once the
 * editor is its own package.
 */

export { useConfigStore } from "../../../store/config";
export { cloneDeep, pruneUnconfiguredProperties } from "../../../utils/helper/helper";
export { applySaveResult, findNode, referencesOf } from "../../../utils/helper/editGraph";
export { checkSelector, checkTextRange, createTextPositionSelector } from "../../../utils/helper/selector";
export { BASE_NODE_REF } from "../../../config/ramen";
export { toEditorAppearance } from "../../../utils/helper/appearance";
export {
  familyRefOf,
  findShape,
  getClassifierRef,
  getMappedAttributeNames,
  getMissingReferences,
  getShapeConfig,
  getTextShapes,
  getAttributeConfig,
  getNodeAttributes,
  getShapeProperties,
  isEmptyValue,
  shapeRefOf,
  validateValue,
} from "../../../utils/helper/modelHelper";

export type { IAnnotation } from "../../../models/IAnnotation";
export type { TextPositionSelector } from "../../../utils/helper/selector";
export type {
  Annotation,
  AnnotationExtent,
  AnnotationNode,
  AppearanceOverride,
  EditGraph,
  EditNode,
  EditRelation,
  ElementNodeStatus,
  HighlightTextStyle,
  IconSpecInput,
  MarkerStyle,
  MathTextStyle,
  ModelAnnotationShape,
  ModelAttribute,
  ModelContext,
  NativeType,
  TextAnnotationAppearance,
  TextEditorSettings as ShapeTextSettings,
} from "../../../models/types";
