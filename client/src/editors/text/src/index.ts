/**
 * Public entry point of the text editor. Code outside of `editors/text` imports the editor only from here, from
 * `config/*` (which only holds constants and is safe to import from modules the editor itself depends on), or from
 * `rendering/*` (pure rendering of appearances, without the extensions and their store, e.g. for previews).
 *
 * Interim surface: it exports what the app uses today. It gets narrowed down to the editor class, its commands,
 * queries and events once the editor is extracted into its own package.
 */

export { createExtensions, type ExtensionOptions } from "./extensions";
export { ANNOTATION_DECORATION_KEY } from "./extensions/annotationDecoration";

export { default as StandoffConverter } from "./services/standoffConverter";
export { default as AnnotationRangeError } from "./utils/errors/annotationRange.error";

export {
  annotationToGraph,
  collectBlockClassifications,
  collectInlineAnnotations,
  getAnnotationRevision,
  graphToAnnotation,
  normalizeAnnotation,
  stampUuid,
  toAnnotation,
} from "./utils/helper/annotationHelper";
export { createAnnotationChangeCollector } from "./utils/helper/annotationChangesHelper";
export { pastedSliceToRawText } from "./utils/helper/clipboardHelper";
export {
  findDecorationBoundariesByUuid,
  findNodeBoundariesByUuid,
  findNodePosByUuid,
  getVisibleDocRange,
} from "./utils/helper/positionHelper";
export { validateSelection } from "./utils/helper/selectionHelper";
export { resolveSpecialCharacterGroups } from "./utils/helper/specialCharacterHelper";
export { findIncompleteStructuralNodes } from "./utils/helper/structuralCompleteness";
export {
  buildDocStructure,
  getBlockClassificationRanges,
  getBlockKeysBetween,
  getSubtreeKeys,
} from "./utils/helper/structureHelper";

export { PARSE_ISSUE_CODE, type ParseIssueCode } from "./config/constants";
export type {
  AnnotationMapping,
  BlockClassificationRange,
  DocAnnotation,
  EditorSettings,
  IncompleteStructuralNode,
  NativeShape,
  Range,
  SpecialCharacter,
  SpecialCharacterGroup,
  SpecialCharacterGroupConfig,
  StandoffParseIssue,
  TextAnnotationRepresentation,
  ToCItem,
  TiptapJson,
  TiptapNode,
} from "./models/types";
