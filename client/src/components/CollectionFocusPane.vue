<script setup lang="ts">
import { computed, ComputedRef, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";
import Button from "primevue/button";
import { useHierarchyStore } from "../store/hierarchy";
import { useConfigStore } from "../store/config";
import {
  AnnotationNode,
  CollectionNode,
  CollectionFocus,
  EditGraph,
  EditNode,
  ElementRelation,
  HierarchyEntry,
  ModelAnnotationShape,
  ModelAttribute,
  WriteResponse,
} from "../models/types";
import { cloneDeep } from "../utils/helper/helper";
import { addRelation, annotationsOf, applySavedChanges, createNode, deleteNode, toGraphNode } from "../utils/helper/editGraph";
import { relationRefOf } from "../utils/helper/writePayload";
import { BASE_NODE_REF } from "../config/ramen";
import {
  canAddCarriedAnnotation,
  canDeleteCarriedAnnotation,
  getClassifierRef,
  isSystemAttribute,
  isVisible,
} from "../utils/helper/modelHelper";
import { filterBaseNodeLabels } from "../config/ramen";
import InlinePropertiesTable from "./InlinePropertiesTable.vue";
import NodeHistoryLine from "./NodeHistoryLine.vue";
import ParentCountHint from "./ParentCountHint.vue";
import ReferrerCountHint from "./ReferrerCountHint.vue";
import { useDialog } from "primevue";
import { DynamicDialogInstance } from "primevue/dynamicdialogoptions";
import { ANNOTATION_MODAL_PROPS } from "../config/modals";
import AnnotationTypeIcon from "./AnnotationTypeIcon.vue";
import { useAppStore } from "../store/app";
import {
  describeSaveError,
  fillMissingProperties,
  getFieldStatusIcon,
  useInlinePropertySave,
} from "../composables/useInlinePropertySave";
import TieredMenu from "primevue/tieredmenu";
import ConfirmPopup from "primevue/confirmpopup";
import { useConfirm } from "primevue/useconfirm";
import { MenuItem } from "primevue/menuitem";
import CreateCollectionAnnotationModal from "./CreateCollectionAnnotationModal.vue";
import { useCreateAnnotation } from "../composables/useCreateAnnotation";
import { useDeleteHierarchySelection } from "../composables/useDeleteHierarchySelection";
import TagAssignment from "./TagAssignment.vue";
import CollectionLabelInput from "./CollectionLabelInput.vue";
import RAMENNodeIcon from "./RAMENNodeIcon.vue";
import { resolveNodeIcon } from "../config/icons";
import CollectionAnnotationNote from "./CollectionAnnotationNote.vue";
import { useIsScrolling } from "../composables/useIsScrolling";

const props = defineProps<{
  focus: CollectionFocus;
}>();

const { api, addToastMessage, createModalInstance, destroyModalInstance } = useAppStore();

const dialog: ReturnType<typeof useDialog> = useDialog();
const confirm: ReturnType<typeof useConfirm> = useConfirm();
const pane = useTemplateRef<HTMLDivElement>("pane");
const content = useTemplateRef<HTMLDivElement>("content");

const isScrolling = useIsScrolling(content);

const {
  isInitialized: isConfigInitialized,
  annotationHasConstraints,
  getAnnotationShape,
  getCarriedAnnotationShapes,
  getCollectionAttributes,
  getModelContext,
} = useConfigStore();
const { hasPendingUpdates, pendingUpdates, findEntriesInHierarchy } = useHierarchyStore();
const { deleteSelection } = useDeleteHierarchySelection();

const { createCollectionAnnotation: createAnnotation } = useCreateAnnotation("Collection");

// `temporaryWorkData` holds what the inputs show, `initialTemporaryWorkData` what is saved
const temporaryWorkData = ref<CollectionFocus>(cloneDeep(props.focus));
const initialTemporaryWorkData = ref<CollectionFocus>(cloneDeep(props.focus));

const { fieldStates, commitField, commitProperty, handleFieldInput, revertProperty } = useInlinePropertySave(
  () => temporaryWorkData.value.collection,
  () => initialTemporaryWorkData.value.collection,
  transferDataToListItems,
);

// The saved state of the annotations. Each action saves a copy and applies it on success, so it stays `unchanged`.
const graph = ref<EditGraph>(cloneDeep(props.focus.graph));

const annotations = computed<EditNode[]>(() => annotationsOf(graph.value, temporaryWorkData.value.collection.properties.uuid));

/** The annotation the deletion confirmation is open for, and whether its deletion is running */
const annotationPendingDeletion = ref<string | null>(null);
const deletionRunning = ref<boolean>(false);

/** Whether an annotation without constraints is being saved right away (guards "Add annotation" against double clicks) */
const annotationCreationRunning = ref<boolean>(false);

const collectionFields: ComputedRef<ModelAttribute[]> = computed(() => {
  return isConfigInitialized.value
    ? getCollectionAttributes(temporaryWorkData.value.collection).filter(
        (field) => isVisible(getModelContext(), field) && !isSystemAttribute(getModelContext(), field),
      )
    : [];
});

/** The Collection's type label shown in UI texts (e.g. "Letter"), "element" if it has none. */
const displayLabel = computed<string>(
  () => filterBaseNodeLabels(temporaryWorkData.value.collection.nodeLabels).join(", ") || "element",
);

const availableAnnotationShapes: ComputedRef<ModelAnnotationShape[]> = computed(() =>
  getCarriedAnnotationShapes(temporaryWorkData.value.collection),
);

/** The shapes of the Collection's annotations, one per annotation, for the model's limits per carrier */
const carriedShapes = computed<ModelAnnotationShape[]>(() =>
  annotations.value.map(getAnnotationShape).filter((shape): shape is ModelAnnotationShape => shape !== undefined),
);

const annotationMenu = useTemplateRef<InstanceType<typeof TieredMenu>>("annotation-menu");

const annotationMenuItems: ComputedRef<MenuItem[]> = computed(() => {
  return availableAnnotationShapes.value
    .toSorted((a, b) => a.type.localeCompare(b.type))
    .map((shape: ModelAnnotationShape) => ({
      label: shape.type,
      annotationShape: shape,
      disabled: !canAddAnnotation(shape),
      command: () => handleAnnotationButtonClick(shape),
    }));
});

/** Whether the model allows no further annotation of any type on the Collection */
const isAnnotationLimitReached = computed<boolean>(() => annotationMenuItems.value.every((item) => item.disabled));

enrichCollectionData();

watch(
  () => props.focus.collection.properties.uuid,
  () => {
    // Runs before the DOM switches, so a field that is still being edited is saved to the previous Collection
    commitActiveField();

    temporaryWorkData.value = cloneDeep(props.focus);
    initialTemporaryWorkData.value = cloneDeep(props.focus);
    graph.value = cloneDeep(props.focus.graph);
    fieldStates.value = {};

    enrichCollectionData();
  },
);

onBeforeUnmount(commitActiveField);

/**
 * Whether the model allows another annotation of the shape on the Collection (upper bound of its `HAS_ANNOTATION`
 * relation per carrier). Without a resolvable classifier, nothing is restricted.
 *
 * @param {ModelAnnotationShape} shape - The annotation shape.
 * @returns {boolean} `true` if it can be added.
 */
function canAddAnnotation(shape: ModelAnnotationShape): boolean {
  const carrierRef: string | null = getClassifierRef(getModelContext(), temporaryWorkData.value.collection);

  return !carrierRef || canAddCarriedAnnotation(getModelContext(), carrierRef, shape, carriedShapes.value);
}

/**
 * Whether the model allows deleting the annotation (lower bound of its `HAS_ANNOTATION` relation per carrier).
 *
 * @param {Pick<EditNode, "shapeRef">} annotation - The annotation.
 * @returns {boolean} `true` if it can be deleted.
 */
function canDeleteAnnotation(annotation: Pick<EditNode, "shapeRef">): boolean {
  const carrierRef: string | null = getClassifierRef(getModelContext(), temporaryWorkData.value.collection);
  const shape: ModelAnnotationShape | undefined = getAnnotationShape(annotation);

  return !carrierRef || !shape || canDeleteCarriedAnnotation(getModelContext(), carrierRef, shape, carriedShapes.value);
}

/**
 * The relation from the shown Collection to a new annotation.
 *
 * @param {AnnotationNode} annotation - The new annotation.
 * @returns {ElementRelation} The `HAS_ANNOTATION` relation.
 */
function carrierRelationOf(annotation: AnnotationNode): ElementRelation {
  const collection: CollectionNode = initialTemporaryWorkData.value.collection;

  return {
    from: collection.properties.uuid,
    relationRef: relationRefOf(
      getModelContext(),
      collection.classifierRef ?? BASE_NODE_REF.Collection,
      "HAS_ANNOTATION",
      annotation.classifierRef ?? BASE_NODE_REF.Annotation,
    ),
    type: "HAS_ANNOTATION",
    to: annotation.properties.uuid,
  };
}

/**
 * Blurs the focused element inside the pane, which saves it via the focusout/blur handlers.
 *
 * @returns {void} This function does not return any value.
 */
function commitActiveField(): void {
  const active: Element | null = document.activeElement;

  if (active instanceof HTMLElement && pane.value?.contains(active)) {
    active.blur();
  }
}

/**
 * Fills in the missing properties of the collection's type with `null`.
 *
 * @returns {void} This function does not return any value.
 */
function enrichCollectionData(): void {
  fillMissingProperties(temporaryWorkData.value.collection, getCollectionAttributes(temporaryWorkData.value.collection));
}

function findAnnotationByUuid(uuid: string): AnnotationNode | undefined {
  const found: EditNode | undefined = annotations.value.find((annotation) => annotation.properties.uuid === uuid);

  if (!found) {
    console.error(`Annotation with UUID ${uuid} not found in existing annotations.`);

    return;
  }

  return found as unknown as AnnotationNode;
}

/**
 * Opens the annotation type menu, or creates the annotation directly if there is only one type.
 *
 * @param {Event} event - The click event, used to anchor the menu.
 * @returns {void} This function does not return any value.
 */
function handleAddAnnotationClick(event: Event): void {
  const items: MenuItem[] = annotationMenuItems.value;

  if (items.length === 1) {
    items[0].command?.({ originalEvent: event, item: items[0] });
  } else {
    annotationMenu.value?.toggle(event);
  }
}

/**
 * Creates an annotation of the given shape on the Collection: through the modal if the shape has constraints,
 * otherwise saved right away. Ignored while such a save is running or if the model allows no further annotation of the
 * shape.
 *
 * @param {ModelAnnotationShape} shape - The annotation shape.
 * @returns {void} This function does not return any value.
 */
function handleAnnotationButtonClick(shape: ModelAnnotationShape): void {
  if (annotationCreationRunning.value || !canAddAnnotation(shape)) {
    return;
  }

  const newAnnotation: AnnotationNode = createAnnotation({ shape });
  const changed: EditGraph = cloneDeep(graph.value);

  createNode(changed, toGraphNode(getModelContext(), newAnnotation));
  addRelation(changed, carrierRelationOf(newAnnotation));

  if (annotationHasConstraints(shape)) {
    openAnnotationModal(changed, newAnnotation.properties.uuid, `Add annotation: ${shape.type}`);
  } else {
    annotationCreationRunning.value = true;

    void saveGraph(changed).finally(() => {
      annotationCreationRunning.value = false;
    });
  }
}

/**
 * Applies a graph the {@linkcode CreateCollectionAnnotationModal} saved.
 *
 * @param {EditGraph} saved - The graph as it was saved.
 * @param {WriteResponse} result - The server's response to the save.
 * @returns {void} This function does not return any value.
 */
function handleAnnotationSaved(saved: EditGraph, result: WriteResponse): void {
  applySavedChanges(graph.value, saved, result);
}

/**
 * Deletes the annotation of the open confirmation and closes the popup on success.
 *
 * @param {() => void} closePopup - Closes the confirmation popup.
 * @returns {Promise<void>} Resolves when the deletion is done.
 */
async function handleConfirmDeletion(closePopup: () => void): Promise<void> {
  const uuid: string | null = annotationPendingDeletion.value;
  const annotation: AnnotationNode | undefined = uuid ? findAnnotationByUuid(uuid) : undefined;

  if (!uuid || !annotation || deletionRunning.value) {
    return;
  }

  const changed: EditGraph = cloneDeep(graph.value);

  deleteNode(changed, uuid);
  deletionRunning.value = true;

  try {
    if (await saveGraph(changed)) {
      annotationPendingDeletion.value = null;
      closePopup();
    }
  } finally {
    deletionRunning.value = false;
  }
}

/**
 * Opens the deletion confirmation next to the annotation.
 *
 * @param {string} uuid - UUID of the annotation in `annotations`.
 * @param {Event} event - The click event, used to anchor the confirmation popup.
 * @returns {void} This function does not return any value.
 */
function handleDeleteAnnotation(uuid: string, event: Event): void {
  const annotation: AnnotationNode | undefined = findAnnotationByUuid(uuid);

  // Don't switch to another annotation while a deletion is running
  if (!annotation || deletionRunning.value || !canDeleteAnnotation(annotation)) {
    return;
  }

  annotationPendingDeletion.value = uuid;

  confirm.require({
    group: "annotation-delete",
    target: event.currentTarget as HTMLElement,
    message: `Delete annotation “${annotation.properties.type}”?`,
  });
}

/**
 * Opens the {@linkcode CreateCollectionAnnotationModal} for an existing annotation.
 *
 * @param {string} uuid - UUID of the annotation in `annotations`.
 * @returns {void} This function does not return any value.
 */
function handleEditAnnotation(uuid: string): void {
  const annotation: AnnotationNode | undefined = findAnnotationByUuid(uuid);

  if (!annotation) {
    return;
  }

  if (!getAnnotationShape(annotation)) {
    addToastMessage({
      severity: "warn",
      summary: "Annotation type not configured",
      detail: `"${annotation.properties.type}" annotations can't be edited, since the type is not configured for ${displayLabel.value}.`,
    });
    return;
  }

  openAnnotationModal(cloneDeep(graph.value), uuid, `Edit annotation: ${annotation.properties.type}`);
}

/**
 * Opens the {@linkcode CreateCollectionAnnotationModal}, which saves the annotation itself.
 *
 * @param {EditGraph} changed - A copy of the graph to edit in, with the new annotation already in it when creating.
 * @param {string} annotationUuid - UUID of the annotation to edit.
 * @param {string} header - The modal header.
 * @returns {void} This function does not return any value.
 */
function openAnnotationModal(changed: EditGraph, annotationUuid: string, header: string): void {
  const instance: DynamicDialogInstance = dialog.open(CreateCollectionAnnotationModal, {
    props: { ...ANNOTATION_MODAL_PROPS, header },
    data: { graph: changed, annotationUuid },
    emits: { onSaved: handleAnnotationSaved },
    onClose: () => destroyModalInstance(instance),
  });

  createModalInstance(instance);
}

/**
 * Saves a changed copy of the graph without a modal and applies it on success.
 * Counts as a pending update, so the Collection can't be deleted meanwhile.
 *
 * @param {EditGraph} changed - The copy with the changes to save.
 * @returns {Promise<boolean>} Whether the changes were saved.
 */
async function saveGraph(changed: EditGraph): Promise<boolean> {
  // The pane may show another Collection by the time the save is done
  const target: EditGraph = graph.value;

  pendingUpdates.value++;

  try {
    const result: WriteResponse = await api.saveGraph(changed);

    applySavedChanges(target, changed, result);

    return true;
  } catch (error: unknown) {
    addToastMessage({ severity: "error", summary: "Not saved", detail: describeSaveError(error), life: 8000 });

    return false;
  } finally {
    pendingUpdates.value--;
  }
}

/**
 * Shows the saved properties of a Collection in its entries in the hierarchy columns.
 *
 * @param {CollectionNode} data - The saved Collection.
 * @returns {void} This function does not return any value.
 */
function transferDataToListItems(data: CollectionNode): void {
  findEntriesInHierarchy(data.properties.uuid).forEach((entry: HierarchyEntry) => {
    entry.node.properties = data.properties;
    entry.node.nodeLabels = data.nodeLabels;
    entry.node.classifierRef = data.classifierRef;
  });
}

/**
 * Validates the Collection label.
 *
 * @param {unknown} value - The label.
 * @returns {string | null} The validation message, or `null` if the label is valid.
 */
function validateLabel(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? null : "The name must not be empty.";
}
</script>

<template>
  <div ref="pane" class="collection-focus-pane h-full flex flex-col items-center p-2">
    <div class="main grow flex flex-col gap-1 w-full">
      <div class="buttons flex justify-between items-center gap-1">
        <div class="buttons-start flex flex-wrap justify-start gap-1 min-w-0">
          <TagAssignment :node="temporaryWorkData.collection" />
        </div>
        <div class="buttons-end flex justify-end gap-1">
          <Button
            as="a"
            :href="`/api/tools/shoyu/collections/${temporaryWorkData.collection.properties.uuid}`"
            target="_blank"
            rel="noopener"
            severity="secondary"
            icon="icon-external-link"
            size="small"
            title="View on the website"
          />
        </div>
      </div>

      <div class="label-section">
        <h3 class="label-heading">
          <span class="sr-only">{{ temporaryWorkData.collection.properties.label }}</span>
          <RAMENNodeIcon
            v-tooltip.hover.top="{
              value: filterBaseNodeLabels(temporaryWorkData.collection.nodeLabels).join(', '),
              showDelay: 50,
            }"
            :spec="resolveNodeIcon(temporaryWorkData.collection)"
            :size="30"
          />
          <span class="label-input-wrapper">
            <CollectionLabelInput
              v-model:label="temporaryWorkData.collection.properties.label"
              subtle
              :disabled="fieldStates.label?.state === 'saving'"
              @commit="commitProperty('label', validateLabel)"
              @revert="revertProperty('label')"
            />
            <span
              v-if="fieldStates.label"
              v-tooltip.bottom="fieldStates.label.message"
              class="field-status label-status"
              :class="[`is-${fieldStates.label.state}`, getFieldStatusIcon(fieldStates.label)]"
            ></span>
          </span>
        </h3>
      </div>
      <!-- Pinned above the properties, so they stay in view while the properties scroll -->
      <div
        v-if="annotations.length > 0 || availableAnnotationShapes.length > 0"
        class="annotations-pane flex flex-wrap items-center gap-1"
      >
        <CollectionAnnotationNote
          v-for="annotation in annotations"
          :key="annotation.properties.uuid"
          :graph="graph"
          :annotation-uuid="annotation.properties.uuid"
          :disabled="deletionRunning && annotationPendingDeletion === annotation.properties.uuid"
          :required="!canDeleteAnnotation(annotation)"
          @edit="handleEditAnnotation(annotation.properties.uuid)"
          @delete="handleDeleteAnnotation(annotation.properties.uuid, $event)"
        />
        <div v-if="availableAnnotationShapes.length > 0" class="annotation-button-pane">
          <Button
            class="add-annotation-button"
            icon="icon-plus"
            label="Add annotation"
            severity="secondary"
            variant="outlined"
            size="small"
            aria-haspopup="true"
            :loading="annotationCreationRunning"
            :disabled="annotationCreationRunning || isAnnotationLimitReached"
            :title="isAnnotationLimitReached ? 'The model allows no more annotations here' : undefined"
            @click="handleAddAnnotationClick($event)"
          />
          <TieredMenu ref="annotation-menu" :model="annotationMenuItems" popup>
            <template #item="{ item, props: itemProps, hasSubmenu }">
              <a class="annotation-menu-item flex items-center gap-2" v-bind="itemProps.action">
                <span class="annotation-menu-icon">
                  <AnnotationTypeIcon :shape="item.annotationShape" />
                </span>
                <span>{{ item.label }}</span>
                <i v-if="hasSubmenu" class="icon-chevron-right ml-auto"></i>
              </a>
            </template>
          </TieredMenu>
        </div>
        <ConfirmPopup group="annotation-delete">
          <template #container="{ message, acceptCallback }">
            <div class="delete-confirmation">
              <span>{{ message.message }}</span>
              <Button
                icon="icon-trash-2"
                label="Delete"
                severity="danger"
                size="small"
                :loading="deletionRunning"
                :disabled="deletionRunning"
                @click="handleConfirmDeletion(acceptCallback)"
              />
            </div>
          </template>
        </ConfirmPopup>
      </div>
      <div ref="content" class="content scrollbar-on-demand" :class="{ 'is-scrolling': isScrolling }">
        <div class="properties-pane">
          <InlinePropertiesTable
            :fields="collectionFields"
            :properties="temporaryWorkData.collection.properties"
            :field-states="fieldStates"
            @input="handleFieldInput"
            @commit="commitField"
            @revert="(field) => revertProperty(field.attribute.name)"
          />
        </div>
      </div>
    </div>

    <div class="pane-footer">
      <div class="counts">
        <ParentCountHint v-if="(props.focus.collection.meta?.parentCount ?? 0) > 1" :node="props.focus.collection" />
        <ReferrerCountHint v-if="(props.focus.collection.meta?.referrerCount ?? 0) > 0" :node="props.focus.collection" />
      </div>
      <NodeHistoryLine :node="initialTemporaryWorkData.collection" class="history" />
    </div>

    <div class="buttons flex justify-center gap-2 mt-2">
      <Button
        :disabled="hasPendingUpdates"
        icon="icon-trash"
        size="small"
        :title="`Delete ${displayLabel}`"
        text
        severity="danger"
        @click="deleteSelection"
      ></Button>
    </div>
  </div>
</template>

<style scoped>
.collection-focus-pane {
  position: relative;
  z-index: var(--z-index-focus-pane);
}

.collection-focus-pane,
.main {
  overflow-y: hidden;
}

.label-section {
  line-break: auto;
  min-height: 3rem;
  flex-shrink: 0;
  text-align: center;
  padding: 0 5px;

  h3 {
    margin: 0;
  }
}

.label-heading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}

.annotations-pane {
  flex-shrink: 0;
  padding-bottom: 0.5rem;
  border-bottom: 1px solid var(--p-content-border-color);
}

.content {
  flex-grow: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
}

.field-status {
  font-size: 0.8125rem;
  color: var(--p-text-muted-color);
}

.label-input-wrapper {
  position: relative;
  min-width: 0;
}

.label-status {
  position: absolute;
  top: 50%;
  left: 100%;
  height: 1em;
  margin-top: -0.5em;
  margin-left: 0.375rem;
  line-height: 1;
}

.field-status.is-error {
  color: var(--p-red-600);
  cursor: help;
}

.add-annotation-button {
  border-style: dashed;
}

.delete-confirmation {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem;
}

.annotation-menu-item {
  line-height: 1.4;
}

.annotation-menu-icon {
  display: block;
  flex-shrink: 0;
  width: 16px;
  height: 16px;
}

.pane-footer {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  column-gap: 1rem;
  width: 100%;
  margin-top: 0.5rem;

  .counts {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .history {
    margin: 0;
  }
}
</style>
