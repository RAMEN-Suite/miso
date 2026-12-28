import type { ContentChanges, ContentEditor } from "../editors/core";
import type {
  Annotation,
  ContentNode,
  EditGraph,
  Fingerprint,
  ModelAttribute,
  ModelContext,
  WriteResponse,
} from "../models/types";
import AppError from "../errors/app.error";
import { cloneDeep } from "../utils/helper/helper";
import { stampFingerprints } from "../utils/helper/editGraph";
import { getClassifierRef, getMediumAttributeName, getSystemAttributes, validateValue } from "../utils/helper/modelHelper";
import { toContentSaveGraph } from "../utils/helper/writePayload";
import type ApiService from "./api";

/** What saving a Content needs besides the editor and the Content */
export interface ContentSaveOptions {
  api: Pick<ApiService, "saveGraph">;
  context: ModelContext;
  /** Fingerprints of the Content and its annotations as last loaded or saved, by uuid. Updated by the save. */
  fingerprints: Map<string, Fingerprint>;
}

/** What a successful save returns */
export interface ContentSaveOutcome {
  /** The Content as saved, with the editor's body and the time of the save */
  content: ContentNode;
  /** The time of the save (ISO 8601, UTC) */
  stampedAt: string;
}

/**
 * The visible attributes of a Content whose values the model doesn't allow.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute[]} fields - The attributes to check.
 * @param {ContentNode} content - The Content with its current properties.
 * @returns {ModelAttribute[]} The invalid attributes, empty if all are valid.
 */
export function findInvalidAttributes(context: ModelContext, fields: ModelAttribute[], content: ContentNode): ModelAttribute[] {
  return fields.filter((field) => validateValue(context, field, content.properties[field.attribute.name]).length > 0);
}

/**
 * Saves a Content with its properties, its body and its annotations from the editor, then makes the editor take over
 * the saved state. Without an editor (a medium that can't be edited yet), only the properties are saved. The caller
 * checks `editor.state.getSaveProblems()` and the properties first.
 *
 * @param {ContentEditor<Annotation> | null} editor - The editor of the Content, `null` if there is none.
 * @param {ContentNode} content - The Content with its current properties.
 * @param {ContentSaveOptions} options - The API, the model context and the fingerprints.
 * @returns {Promise<ContentSaveOutcome>} The saved Content and the time of the save.
 * @throws {Error} If the changes can't be converted or the save fails. The editor is left untouched then.
 */
export async function saveContent(
  editor: ContentEditor<Annotation> | null,
  content: ContentNode,
  { api, context, fingerprints }: ContentSaveOptions,
): Promise<ContentSaveOutcome> {
  const bodyAttribute: string | undefined = getMediumAttributeName(context, content);

  if (editor && !bodyAttribute) {
    throw new AppError(`The Content type ${content.classifierRef} has no medium, so its body can't be saved.`);
  }

  const changes: ContentChanges<Annotation> | null = editor?.state.getChanges() ?? null;
  const body: Record<string, string> = changes && bodyAttribute ? { [bodyAttribute]: changes.body } : {};

  // All properties, since the save replaces the stored ones
  const savedContent: ContentNode = {
    properties: { ...cloneDeep(content.properties), ...body },
    nodeLabels: [...content.nodeLabels],
    classifierRef: content.classifierRef,
    // Read-time counts, kept for the metadata panel; writes ignore them
    meta: content.meta,
  };

  const graph: EditGraph = toContentSaveGraph(context, savedContent, changes?.annotations ?? []);

  stampFingerprints(graph, fingerprints);

  const result: WriteResponse = await api.saveGraph(graph);

  Object.entries(result.fingerprints).forEach(([uuid, fingerprint]) => fingerprints.set(uuid, fingerprint));
  takeModifiedAt(context, savedContent, result.stampedAt);

  if (editor && changes) {
    editor.commands.applySaved(changes, result);
  }

  return { content: savedContent, stampedAt: result.stampedAt };
}

/**
 * Sets the Content's MODIFIED_AT attribute to the time the server stamped on the save, which the write response only
 * carries as `stampedAt`.
 *
 * @param {ModelContext} context - The model context.
 * @param {ContentNode} content - The Content, changed in place.
 * @param {string} stampedAt - The time of the save.
 * @returns {void} This function does not return any value.
 */
export function takeModifiedAt(context: ModelContext, content: ContentNode, stampedAt: string): void {
  const classifierRef: string | null = getClassifierRef(context, content);
  const name: string | undefined = classifierRef
    ? getSystemAttributes(context, classifierRef).MODIFIED_AT?.attribute.name
    : undefined;

  if (name) {
    (content.properties as unknown as Record<string, unknown>)[name] = stampedAt;
  }
}
