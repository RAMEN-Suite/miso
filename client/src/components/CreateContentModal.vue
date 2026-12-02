<script setup lang="ts">
import { ref, inject, watch, Ref } from "vue";
import { useRoute } from "vue-router";
import { CollectionNode, ContentNode, EditGraph, HierarchyNode, ModelContext, NodeTypeOption } from "../models/types";
import ContentCreateForm from "./ContentCreateForm.vue";
import { useAppStore } from "../store/app";
import { getErrorMessage } from "../utils/helper/error";
import { useConfigStore } from "../store/config";
import { BASE_NODE_REF } from "../config/ramen";
import { addExistingNode, addRelation, createNode, toGraphNode } from "../utils/helper/editGraph";
import { relationRefOf } from "../utils/helper/writePayload";
import { DynamicDialogInstance } from "primevue/dynamicdialogoptions";

const dialogRef = inject<Ref<DynamicDialogInstance>>("dialogRef");

if (!dialogRef) {
  throw new Error("dialogRef not provided - component must be used inside a DynamicDialog");
}

const emit = defineEmits<{
  (e: "close"): void;
  (e: "success", content: HierarchyNode): void;
}>();

const route = useRoute();

const { api, addToastMessage } = useAppStore();
const { getModelContext } = useConfigStore();

const parentCollection: CollectionNode | null = dialogRef.value.data.parentCollection;
const nodeType: NodeTypeOption = dialogRef.value.data.nodeType;

const isLoading = ref<boolean>(false);

watch(() => route.path, closeModal);

function closeModal() {
  dialogRef?.value?.close();
}

/**
 * The graph for the create endpoint: the new Content, and its `PART_OF` relation to the parent unless it is created at
 * top level.
 *
 * @param {ContentNode} contentNode - The new content node.
 * @param {CollectionNode | null} parent - The parent collection, or null for top-level.
 * @returns {EditGraph} The graph to save.
 */
function toCreationGraph(contentNode: ContentNode, parent: CollectionNode | null): EditGraph {
  const context: ModelContext = getModelContext();
  const graph: EditGraph = { nodes: [], relations: [] };

  createNode(graph, toGraphNode(context, contentNode));

  if (parent) {
    addExistingNode(graph, toGraphNode(context, parent));
    addRelation(graph, {
      from: contentNode.properties.uuid,
      relationRef: relationRefOf(
        context,
        contentNode.classifierRef ?? BASE_NODE_REF.Content,
        "PART_OF",
        parent.classifierRef ?? BASE_NODE_REF.Collection,
      ),
      type: "PART_OF",
      to: parent.properties.uuid,
    });
  }

  return graph;
}

/**
 * Saves the new Content in the hierarchy and closes the modal.
 *
 * @param {ContentNode} contentNode - The new Content from the form.
 * @returns {Promise<void>} Resolves when the save is done.
 */
async function handleSubmit(contentNode: ContentNode): Promise<void> {
  if (isLoading.value) {
    return;
  }

  isLoading.value = true;

  try {
    await api.saveGraph(toCreationGraph(contentNode, parentCollection));

    emit("success", contentNode);

    dialogRef?.value.close({ content: contentNode });
  } catch (error: unknown) {
    console.error("Error creating the text:", error);
    addToastMessage({
      severity: "error",
      summary: "Not created",
      detail: getErrorMessage(error, "The text could not be created."),
      life: 8000,
    });
  } finally {
    isLoading.value = false;
  }
}
</script>

<template>
  <ContentCreateForm :node-type="nodeType" submit-label="Create" :loading="isLoading" @submit="handleSubmit" />
</template>
