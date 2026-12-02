<script setup lang="ts">
import { computed, inject, watch, toValue, Ref } from "vue";
import Button from "primevue/button";
import Divider from "primevue/divider";
import { PickedNode, useAddNode } from "../composables/useAddNode";
import { RouteLocationNormalizedLoaded, useRoute } from "vue-router";
import { CollectionNode, ContentNode, EntityNode, NodeTypeOption, ReferenceNodeLabel } from "../models/types";
import NodeSearchbar from "./NodeSearchbar.vue";
import CollectionCard from "./CollectionCard.vue";
import TextCard from "./TextCard.vue";
import EntityCard from "./EntityCard.vue";
import ContentCreateForm from "./ContentCreateForm.vue";
import EntityCreateForm from "./EntityCreateForm.vue";
import { DynamicDialogInstance } from "primevue/dynamicdialogoptions";

const dialogRef = inject<Ref<DynamicDialogInstance>>("dialogRef");

if (!dialogRef) {
  throw new Error("dialogRef not provided - component must be used inside a DynamicDialog");
}

const route: RouteLocationNormalizedLoaded = useRoute();

const { currentStep, node: nodeToAdd, setPipelineStep, setNode, finish: finishProcess } = useAddNode();

const baseNodeLabel: ReferenceNodeLabel = dialogRef.value.data.baseNodeLabel;
const nodeType: NodeTypeOption = dialogRef.value.data.nodeType;

if (!nodeType) {
  throw new Error("nodeType not provided - the node type must be chosen before opening the modal");
}

const emit = defineEmits<{
  (e: "close"): void;
  (e: "submit", node: PickedNode): void;
}>();

const nodeAsCollection = computed(() => nodeToAdd.value?.node as CollectionNode | undefined);
const nodeAsText = computed(() => nodeToAdd.value?.node as ContentNode | undefined);
const nodeAsEntity = computed(() => nodeToAdd.value?.node as EntityNode | undefined);

const canCreateNode = computed<boolean>(() => baseNodeLabel === "Content" || baseNodeLabel === "Entity");

watch(() => route.path, closeModal);

function handleFinishClick(): void {
  if (!nodeToAdd.value) {
    return;
  }

  emit("submit", toValue(nodeToAdd.value));

  finishProcess();
  closeModal();
}

function handleSearchItemSelected(item: CollectionNode | ContentNode | EntityNode) {
  setNode({ node: item, isNew: false });

  setPipelineStep("finishing");
}

/**
 * Adds the node from the create form right away. It is saved together with the reference.
 *
 * @param {ContentNode | EntityNode} newNode - The new Content or Entity node.
 * @returns {void} This function does not return any value.
 */
function handleNodeCreated(newNode: ContentNode | EntityNode): void {
  emit("submit", { node: newNode, isNew: true });

  finishProcess();
  closeModal();
}

function handleGoBack(): void {
  setNode(null);
  setPipelineStep("choosing");
}

function closeModal(): void {
  dialogRef?.value?.close();
}
</script>

<template>
  <div class="modal-container">
    <template v-if="currentStep === 'choosing'">
      <NodeSearchbar :classifier-ref="nodeType.classifierRef" @item-selected="handleSearchItemSelected" />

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
          @click="setPipelineStep('creating')"
        />
      </template>
    </template>
    <template v-if="currentStep === 'creating'">
      <ContentCreateForm
        v-if="baseNodeLabel === 'Content'"
        :node-type="nodeType"
        submit-label="Add"
        cancelable
        @submit="handleNodeCreated"
        @cancel="setPipelineStep('choosing')"
      />
      <EntityCreateForm
        v-else-if="baseNodeLabel === 'Entity'"
        :node-type="nodeType"
        @submit="handleNodeCreated"
        @cancel="setPipelineStep('choosing')"
      />
    </template>
    <template v-if="currentStep === 'finishing'">
      <CollectionCard
        v-if="baseNodeLabel === 'Collection' && nodeAsCollection"
        :node="nodeAsCollection"
        mode="view"
        :show-badge="false"
      />
      <TextCard v-if="baseNodeLabel === 'Content' && nodeAsText" :node="nodeAsText" mode="view" :show-badge="false" />
      <EntityCard v-if="baseNodeLabel === 'Entity' && nodeAsEntity" :node="nodeAsEntity" mode="view" :show-badge="false" />
      <div class="flex justify-center gap-2 mt-6 w-full">
        <Button label="Add" icon="icon-plus" @click="handleFinishClick" />
        <Button label="Go back" icon="icon-arrow-left" severity="secondary" @click="handleGoBack" />
      </div>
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
