<script setup lang="ts">
import { computed, inject, Ref, ref, watch } from "vue";
import Button from "primevue/button";
import { CollectionNode, HierarchyNode } from "../models/types";
import { useAppStore } from "../store/app";
import { useConfigStore } from "../store/config";
import { getErrorMessage } from "../utils/helper/error";
import { getBaseNodeLabel, getTypeLabelText } from "../utils/helper/modelHelper";
import { useRoute } from "vue-router";
import { DynamicDialogInstance } from "primevue/dynamicdialogoptions";

const dialogRef = inject<Ref<DynamicDialogInstance>>("dialogRef");

if (!dialogRef) {
  throw new Error("dialogRef not provided - component must be used inside a DynamicDialog");
}

const emit = defineEmits(["deleted", "canceled"]);

const route = useRoute();

const { api, addToastMessage } = useAppStore();
const { getModelContext } = useConfigStore();

const asyncOperationRunning = ref<boolean>(false);

// Must be computed since PrimeVue's Dialog Service does not allow custom props for components
const nodes = computed<HierarchyNode[]>(() => {
  return dialogRef?.value?.data?.nodes ?? [];
});

/**
 * What is deleted, as the subject of a sentence: the number of elements, or the quoted name of one element (a text's
 * name is its type label, as in the hierarchy).
 */
const subject = computed<string>(() => {
  const node: HierarchyNode | undefined = nodes.value[0];

  if (nodes.value.length > 1 || !node) {
    return `${nodes.value.length} elements`;
  }

  const name: string =
    getBaseNodeLabel(getModelContext(), node) === "Collection"
      ? (node as CollectionNode).properties.label
      : getTypeLabelText(getModelContext(), node);

  return `“${name}”`;
});

const deleteMessage = computed<string>(
  () =>
    `${subject.value} will be deleted, together with everything inside and all annotations. This can NOT be undone. Are you sure?`,
);

/** That deleted elements also vanish from the other Collections they are in (a link is not a copy) */
const linkedMessage = computed<string>(() => {
  const linked: HierarchyNode[] = nodes.value.filter((node: HierarchyNode) => (node.meta?.parentCount ?? 0) > 1);

  if (linked.length === 0) {
    return "";
  }

  if (nodes.value.length === 1) {
    return `It is in ${linked[0].meta?.parentCount} collections and disappears from all of them.`;
  }

  return linked.length === 1
    ? "1 of them is in several collections and disappears from all of them."
    : `${linked.length} of them are in several collections and disappear from all of them.`;
});

/** Why nothing was deleted when other data depends on the selection */
const dependencyMessage = computed<string>(() =>
  nodes.value.length > 1
    ? `${subject.value} can't be deleted, because other data depends on them.`
    : `${subject.value} can't be deleted, because other data depends on this element.`,
);

watch(() => route.path, closeModal);

/**
 * Deletes the nodes in one all-or-nothing request.
 *
 * @returns {Promise<string[]>} The UUIDs of the removed nodes: the requested ones (deleted now or already gone, which
 * the server skips) plus all descendants deleted together with them.
 */
async function deleteNodes(): Promise<string[]> {
  const requestedUuids: string[] = nodes.value.map((node: HierarchyNode) => node.properties.uuid);
  const deletedUuids: string[] = await api.deleteHierarchyNodes(requestedUuids);

  return [...new Set<string>([...requestedUuids, ...deletedUuids])];
}

async function handleSubmitClick(): Promise<void> {
  if (asyncOperationRunning.value || nodes.value.length === 0) {
    return;
  }

  asyncOperationRunning.value = true;

  try {
    const deletedUuids: string[] = await deleteNodes();

    closeModal();

    emit("deleted", deletedUuids);
  } catch (error: unknown) {
    console.error("Error deleting:", error);
    showMessage("error", getErrorMessage(error, "Nothing was deleted.", dependencyMessage.value));
  } finally {
    asyncOperationRunning.value = false;
  }
}

function closeModal(): void {
  dialogRef?.value.close();
}

function showMessage(result: "success" | "error", detail: string = "") {
  addToastMessage({
    severity: result,
    summary: result === "success" ? "Deleted" : "Not deleted",
    detail,
    life: result === "success" ? 2000 : 8000,
  });
}

function handleCancelClick(): void {
  if (asyncOperationRunning.value) {
    return;
  }

  closeModal();
}
</script>

<template>
  <div class="content text-center mb-2">
    <p class="my-4">
      {{ deleteMessage }}
    </p>
    <p v-if="linkedMessage" class="my-4">
      {{ linkedMessage }}
    </p>
  </div>

  <div class="button-container flex justify-center gap-2">
    <Button
      type="submit"
      label="Yes, delete"
      severity="danger"
      :disabled="asyncOperationRunning"
      :loading="asyncOperationRunning"
      @click="handleSubmitClick"
    ></Button>
    <!-- eslint-disable vuejs-accessibility/no-autofocus -- Intended initial focus inside modal -->
    <Button
      type="button"
      label="Cancel"
      title="Cancel"
      severity="secondary"
      :disabled="asyncOperationRunning"
      autofocus
      @click="handleCancelClick"
    ></Button>
    <!-- eslint-enable vuejs-accessibility/no-autofocus -->
  </div>
</template>

<style scoped></style>
