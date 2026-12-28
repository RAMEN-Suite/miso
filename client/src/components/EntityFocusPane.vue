<script setup lang="ts">
import { onScopeDispose, ref, watch } from "vue";
import { EntityNode } from "../models/types";
import { useAppStore } from "../store/app";
import { getErrorMessage } from "../utils/helper/error";
import EntityForm from "./EntityForm.vue";
import LoadingSpinner from "./LoadingSpinner.vue";

const props = defineProps<{
  /** UUID of the selected Entity, `null` if none is selected */
  uuid: string | null;
}>();

const emit = defineEmits<{
  saved: [entity: EntityNode];
  deleted: [uuid: string];
}>();

const { api, addToastMessage } = useAppStore();

const entity = ref<EntityNode | null>(null);
const isLoading = ref<boolean>(false);

let controller: AbortController | null = null;

onScopeDispose(() => controller?.abort());

watch(() => props.uuid, loadEntity, { immediate: true });

/**
 * Passes the deletion of the shown Entity on.
 *
 * @returns {void} This function does not return any value.
 */
function handleDeleted(): void {
  if (entity.value) {
    emit("deleted", entity.value.properties.uuid);
  }
}

/**
 * Loads the selected Entity with its fingerprint and referrer count. A newer selection aborts a running load.
 *
 * @param {string | null} uuid - UUID of the selected Entity.
 * @returns {Promise<void>} Resolves when the Entity is shown or the failure is shown.
 */
async function loadEntity(uuid: string | null): Promise<void> {
  controller?.abort();
  entity.value = null;

  if (!uuid) {
    isLoading.value = false;

    return;
  }

  controller = new AbortController();

  const { signal } = controller;

  isLoading.value = true;

  try {
    const { node } = await api.getNodeWithGraph(uuid, {}, signal);

    if (!signal.aborted) {
      entity.value = node as EntityNode;
    }
  } catch (error: unknown) {
    if (signal.aborted) {
      return;
    }

    addToastMessage({
      severity: "error",
      summary: "Entity could not be opened",
      detail: getErrorMessage(error, ""),
      life: 3000,
    });
  } finally {
    if (!signal.aborted) {
      isLoading.value = false;
    }
  }
}
</script>

<template>
  <div class="entity-focus-pane h-full">
    <LoadingSpinner v-if="isLoading" :size="40" color="grey" />
    <EntityForm
      v-else-if="entity"
      :key="entity.properties.uuid"
      :entity="entity"
      class="h-full p-2 overflow-y-auto"
      @saved="emit('saved', $event)"
      @deleted="handleDeleted"
    />
    <div v-else class="empty-state w-full h-full flex flex-col items-center justify-center gap-2 text-center text-sm">
      <i class="icon-square-dashed-mouse-pointer text-2xl" />
      <small>No entity selected</small>
    </div>
  </div>
</template>

<style scoped>
.entity-focus-pane {
  position: relative;
}

.empty-state {
  color: var(--p-text-muted-color);
}
</style>
