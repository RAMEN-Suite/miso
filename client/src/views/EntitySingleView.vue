<script setup lang="ts">
import { onMounted, onScopeDispose, ref } from "vue";
import { useRouter } from "vue-router";
import Button from "primevue/button";
import { EntityNode } from "../models/types";
import EntityForm from "../components/EntityForm.vue";
import LoadingSpinner from "../components/LoadingSpinner.vue";
import { useAppStore } from "../store/app";
import { getErrorMessage } from "../utils/helper/error";

const props = defineProps<{
  uuid: string;
}>();

const router = useRouter();

const { addToastMessage, api } = useAppStore();

const entity = ref<EntityNode | null>(null);

/** Aborts the loading when the page is left, so it doesn't navigate afterwards. */
const controller = new AbortController();

onScopeDispose(() => controller.abort());

onMounted(async () => {
  const { signal } = controller;

  try {
    const { node } = await api.getNodeWithGraph(props.uuid, {}, signal);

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

    await router.replace("/entities");
  }
});
</script>

<template>
  <div class="entity-page flex flex-col gap-4 p-4">
    <RouterLink to="/entities" class="self-start">
      <Button icon="icon-arrow-left" label="Entities" severity="secondary" text size="small" title="Back to all entities" />
    </RouterLink>

    <EntityForm v-if="entity" :key="entity.properties.uuid" :entity="entity" @deleted="router.push('/entities')" />
    <LoadingSpinner v-else />
  </div>
</template>

<style scoped>
.entity-page {
  max-width: 48rem;
  margin: 0 auto;
}
</style>
