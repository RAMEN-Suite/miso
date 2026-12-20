/**
 * The only module through which the configurator uses code of the app: the config format and its checks, the model
 * accessors, the error message helper, the scroll state of the on-demand scrollbars, and the editor's pure rendering. Nothing here touches the app's stores, so the
 * configurator runs without the backend and without a loaded config.
 */

export {
  CONFIG_SCHEMA_URL,
  checkConfig,
  formatFinding,
  type ConfigFinding,
  type ConfigMapping,
  type MisoConfig,
} from "../schemas/misoConfig.schema";
export {
  ANNOTATION_EXTENT_DESCRIPTIONS,
  ANNOTATION_EXTENTS,
  CONTENT_MEDIA,
  HIGHLIGHT_STYLE_KEYS,
  ICON_KINDS,
  MARKER_KINDS,
  MATH_DISPLAYS,
  describeConfigTerm,
  type ConfigTerm,
} from "../schemas/configBlocks.schema";
export { collectConfigWarnings } from "../utils/helper/configChecks";
export { getErrorMessage } from "../utils/helper/error";
export { useIsScrolling } from "../composables/useIsScrolling";
export {
  attributeRefOf,
  createModelContext,
  findAttribute,
  findShape,
  getAttributeConfig,
  getBaseNodeRef,
  getContentCarrierRefs,
  getContentMedium,
  getOptions,
  getShapeProperties,
  getShapesForNode,
  getSystemAttributeScopes,
  getTypeRef,
  getValueType,
  isList,
  isProtectedAttribute,
  shapeRefOf,
} from "../utils/helper/modelHelper";
export { textAppearanceOf, toEditorAppearance } from "../utils/helper/appearance";
export { BASE_NODE_REF, BASE_NODE_REFS } from "../config/ramen";
export { SYSTEM_ATTRIBUTE_TYPES, SYSTEM_ATTRIBUTES, type SystemAttribute } from "../config/systemAttributes";
export { NATIVE_TYPES, getNativeTypeConfig, nativeTypeIcon } from "../editors/text/src/config/constants";
export { getHighlightStyle } from "../editors/text/src/rendering/highlight";
export { renderMarker } from "../editors/text/src/rendering/marker";
export { default as IconView } from "../components/RAMENNodeIcon.vue";
export { BASE_NODE_ICONS, normalizeIconSpec } from "../config/icons";

export type {
  AnnotationExtent,
  AppearanceOverride,
  AppearanceVariant,
  AttributeOwner,
  ContentMedium,
  HighlightTextStyle,
  IconSpecInput,
  MarkerStyle,
  ModelAnnotationShape,
  ModelAttribute,
  ModelContext,
  NativeType,
  TextAnnotationAppearance,
  TextEditorSettings,
} from "../models/types";
