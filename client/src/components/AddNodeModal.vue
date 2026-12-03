<script setup lang="ts">
import { computed, inject, ref, watch, Ref } from "vue";
import Button from "primevue/button";
import Divider from "primevue/divider";
import { RouteLocationNormalizedLoaded, useRoute } from "vue-router";
import { DynamicDialogInstance } from "primevue/dynamicdialogoptions";
import { CollectionNode, ContentNode, EntityNode, NodeTypeOption, PickedNode, ReferenceNodeLabel } from "../models/types";
import NodeSearchbar from "./NodeSearchbar.vue";
import ContentCreateForm from "./ContentCreateForm.vue";
import EntityCreateForm from "./EntityCreateForm.vue";

const dialogRef = inject<Ref<DynamicDialogInstance>>("dialogRef");

if (!dialogRef) {
  throw new Error("dialogRef not provided - component must be used inside a DynamicDialog");
}

const route: RouteLocationNormalizedLoaded = useRoute();

const baseNodeLabel: ReferenceNodeLabel = dialogRef.value.data.baseNodeLabel;
const nodeType: NodeTypeOption = dialogRef.value.data.nodeType;

if (!nodeType) {
  throw new Error("nodeType not provided - the node type must be chosen before opening the modal");
}

const emit = defineEmits<{
  (e: "close"): void;
  (e: "submit", node: PickedNode): void;
}>();

const canCreateNode = computed<boolean>(() => baseNodeLabel === "Content" || baseNodeLabel === "Entity");

/** Whether the create form is shown instead of the search */
const isCreating = ref<boolean>(false);
/** The search text the create form was opened with, the label of a new Entity */
const initialLabel = ref<string>("");

watch(() => route.path, closeModal);

function closeModal(): void {
  dialogRef?.value?.close();
}

/**
 * Adds the node from the create form right away. It is saved together with the reference.
 *
 * @param {ContentNode | EntityNode} newNode - The new Content or Entity node.
 * @returns {void} This function does not return any value.
 */
function handleNodeCreated(newNode: ContentNode | EntityNode): void {
  submitNode({ node: newNode, isNew: true });
}

/**
 * Adds the node picked in the search right away.
 *
 * @param {CollectionNode | ContentNode | EntityNode} item - The picked node.
 * @returns {void} This function does not return any value.
 */
function handleSearchItemSelected(item: CollectionNode | ContentNode | EntityNode): void {
  submitNode({ node: item, isNew: false });
}

/**
 * Shows the create form instead of the search.
 *
 * @param {string} search - The typed search text, the label of a new Entity.
 * @returns {void} This function does not return any value.
 */
function openCreateForm(search: string): void {
  initialLabel.value = search.trim();
  isCreating.value = true;
}

/**
 * Hands the picked node over as the new reference and closes the modal.
 *
 * @param {PickedNode} picked - The picked node.
 * @returns {void} This function does not return any value.
 */
function submitNode(picked: PickedNode): void {
  emit("submit", picked);

  closeModal();
}
</script>

<template>
  <div class="modal-container">
    <template v-if="!isCreating">
      <NodeSearchbar :classifier-ref="nodeType.classifierRef" @item-selected="handleSearchItemSelected">
        <template v-if="canCreateNode" #empty="{ search }">
          <div class="flex flex-col items-center gap-2">
            <span>No results found</span>
            <Button
              :label="`Create new ${nodeType.name}`"
              icon="icon-plus"
              severity="secondary"
              size="small"
              :title="`Create a new ${nodeType.name} node`"
              @click="openCreateForm(search)"
            />
          </div>
        </template>
      </NodeSearchbar>

      <template v-if="canCreateNode">
        <Divider align="center">
          <span class="text-sm">or create a new one</span>
        </Divider>

        <Button
          :label="`Create new ${nodeType.name}`"
          icon="icon-plus"
          severity="secondary"
          class="w-full"
          :title="`Create a new ${nodeType.name} node`"
          @click="openCreateForm('')"
        />
      </template>
    </template>
    <template v-else>
      <ContentCreateForm
        v-if="baseNodeLabel === 'Content'"
        :node-type="nodeType"
        submit-label="Add"
        cancelable
        @submit="handleNodeCreated"
        @cancel="isCreating = false"
      />
      <EntityCreateForm
        v-else-if="baseNodeLabel === 'Entity'"
        :node-type="nodeType"
        :initial-label="initialLabel"
        @submit="handleNodeCreated"
        @cancel="isCreating = false"
      />
    </template>
  </div>
</template>

<style scoped>
.modal-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow-y: auto;
}
</style>
