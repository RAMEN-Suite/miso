import { useDialog } from "primevue";
import { DynamicDialogInstance } from "primevue/dynamicdialogoptions";
import { Node as PmNode } from "@tiptap/pm/model";
import { Annotation, ElementNodeStatus, ModelAnnotationShape, ModelAttribute } from "../models/types";
import { isNativeType } from "../editors/text/src/config/constants";
import { getShapeProperties } from "../utils/helper/modelHelper";
import { type DocAnnotation, findNodePosByUuid, stampUuid, toAnnotation } from "../editors/text/src";
import { type TextEditorScope, injectTextEditor } from "./useTextEditor";
import { useConfigStore } from "../store/config";
import { useAppStore } from "../store/app";
import { ANNOTATION_MODAL_PROPS } from "../config/modals";
import AnnotationDetailsModal from "../components/AnnotationDetailsModal.vue";

/**
 * Edits the annotation of a structural node (paragraph, heading, line break, ...) in the
 * {@linkcode AnnotationDetailsModal}. Needs to be called in a component's setup, since it opens a dialog.
 *
 * @param {TextEditorScope} scope - The editor scope, the nearest provided one by default.
 * @returns The function to open the modal.
 */
export function useEditStructuralAnnotation(scope: TextEditorScope = injectTextEditor()) {
  const { tiptap, savedStructuralAnnotations } = scope;
  const { getShapeOfNative, getEditorOwnedProperties } = useConfigStore();
  const { createModalInstance, destroyModalInstance } = useAppStore();
  const dialog: ReturnType<typeof useDialog> = useDialog();

  /**
   * Opens the modal for the annotation of the structural node with the given uuid. On submit, the edited annotation
   * is stored in the node's `_annotation` attribute, so the change is part of the document (and undoable).
   *
   * Editor-owned properties (e.g. heading level, cell spans) are left out of the form, since they are edited in the
   * editor itself and taken from the node on save.
   *
   * @param {string} uuid - The node's `uuid` attribute.
   * @returns {void} This function does not return any value.
   */
  function openStructuralAnnotationEditor(uuid: string): void {
    if (!tiptap.value) {
      return;
    }

    const pos: number | null = findNodePosByUuid(tiptap.value.state.doc, uuid);

    // A node without uuid can't be matched when the edited annotation is written back, so the edit would be lost
    if (pos === null) {
      console.warn(`The annotation of node "${uuid}" can't be edited, since the node can't be found by its uuid`);
      return;
    }

    const node: PmNode | null = tiptap.value.state.doc.nodeAt(pos);

    if (!node) {
      return;
    }

    const native: string = node.type.name;
    const shape: ModelAnnotationShape | undefined = isNativeType(native) ? getShapeOfNative(native) : undefined;

    if (!isNativeType(native) || !shape) {
      console.error(`"${native}" has no structural annotation shape.`);
      return;
    }

    const editorOwned: string[] = getEditorOwnedProperties(native).map((p) => p.property);
    const isEditableInForm = (field: ModelAttribute): boolean => !editorOwned.includes(field.attribute.name);

    const status: ElementNodeStatus = savedStructuralAnnotations.value?.has(uuid) ? "unchanged" : "created";
    // The node's uuid, which the annotation is saved with (the one in `_annotation` is stale for split or new blocks)
    const annotation: Annotation = toAnnotation(node.attrs._annotation as DocAnnotation, status);

    stampUuid(annotation, uuid);

    const instance: DynamicDialogInstance = dialog.open(AnnotationDetailsModal, {
      props: {
        ...ANNOTATION_MODAL_PROPS,
        header: `Edit annotation: ${shape.type}`,
      },
      data: {
        annotation,
        propertyFields: getShapeProperties(shape).filter(isEditableInForm),
        mode: "edit",
      },
      emits: {
        onSubmit: (updated: Annotation) => {
          tiptap.value?.commands.updateStructuralAnnotation(uuid, updated);
        },
      },
      onClose: () => destroyModalInstance(instance),
    });

    createModalInstance(instance);
  }

  /**
   * Moves the caret to the structural node with the given uuid and scrolls it into view, so it's clear which node is
   * meant (e.g. which of several line breaks), then opens its annotation in the modal.
   *
   * @param {string} uuid - The node's `uuid` attribute.
   * @returns {void} This function does not return any value.
   */
  function revealStructuralAnnotation(uuid: string): void {
    if (!tiptap.value) {
      return;
    }

    const pos: number | null = findNodePosByUuid(tiptap.value.state.doc, uuid);

    if (pos !== null) {
      tiptap.value.chain().focus().setTextSelection(pos).scrollIntoView().run();
    }

    openStructuralAnnotationEditor(uuid);
  }

  return { openStructuralAnnotationEditor, revealStructuralAnnotation };
}
