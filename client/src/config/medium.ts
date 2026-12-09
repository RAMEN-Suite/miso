import type { BaseNodeProperties, ContentMedium, ModelContext, Node } from "../models/types";
import { getClassifierRef, getContentMedium } from "../utils/helper/modelHelper";
import { BASE_NODE_REF } from "./ramen";

/** The value type of an editor field */
type EditorFieldType = "String" | "Boolean";

/**
 * The fields the text editor stores flat on annotations carried by a text Content, with their value types and whether
 * they are mandatory there. `isZeroPoint` is only set on zero-point annotations. Not part of the model, the server
 * checks them on its own (`server/src/utils/instanceMapper.ts`, keep both in sync).
 */
export const TEXT_ANNOTATION_EDITOR_FIELDS: Readonly<Record<string, { type: EditorFieldType; required: boolean }>> = {
  text: { type: "String", required: true },
  isZeroPoint: { type: "Boolean", required: false },
};

/**
 * The attribute holding the body of a Content, per medium (e.g. the `text` of a text Content). It is edited by the
 * medium's editor, never as one of the Content's properties. A fixed convention, never configurable. Mirrored in
 * `server/src/constants.ts`.
 */
export const MEDIUM_ATTRIBUTES: Readonly<Partial<Record<ContentMedium, string>>> = {
  text: "text",
};

/**
 * The name of the attribute holding the body of a Content (e.g. `text`), from its medium, see
 * {@linkcode MEDIUM_ATTRIBUTES}.
 *
 * @param {ModelContext} context - The model context.
 * @param {Node} content - The Content.
 * @returns {string | undefined} The attribute name, `undefined` if the Content's medium has no body attribute.
 */
export function getMediumAttributeName(context: ModelContext, content: Node<BaseNodeProperties>): string | undefined {
  const medium: ContentMedium | undefined = getContentMedium(
    context,
    getClassifierRef(context, content) ?? BASE_NODE_REF.Content,
  );

  return medium ? MEDIUM_ATTRIBUTES[medium] : undefined;
}
