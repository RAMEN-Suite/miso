<script setup lang="ts">
import Button from "primevue/button";
import Fieldset from "primevue/fieldset";
import InputText from "primevue/inputtext";
import Panel from "primevue/panel";
import { ref, watch } from "vue";
import { useAppStore } from "../store/app.ts";
import { getErrorMessage } from "../utils/helper/error.ts";
import { ContentNode, ModelAttribute, NodeAncestry } from "../models/types.ts";
import HierarchyBreadcrumbs from "./HierarchyBreadcrumbs.vue";
import FormPropertiesSection from "./FormPropertiesSection.vue";
import NodeHistoryLine from "./NodeHistoryLine.vue";
import ReferrerCountHint from "./ReferrerCountHint.vue";

const { api, addToastMessage } = useAppStore();

/** The properties of the Content, edited in place and saved with the editor's save */
const properties = defineModel<Record<string, unknown>>("properties", { required: true });

const props = defineProps<{
  contentUuid: string;
  /** The Content's properties to edit, without the text body */
  fields: ModelAttribute[];
  /** The Content as last saved, for its created and modified times */
  savedContent: ContentNode;
}>();

const paths = ref<NodeAncestry[]>([]);

async function handleCopy(): Promise<void> {
  await navigator.clipboard.writeText(props.contentUuid);
}

watch(
  () => props.contentUuid,
  async () => {
    let ancestries: NodeAncestry[];

    try {
      ancestries = await api.getHierarchyNodeAncestry(props.contentUuid);
    } catch (error: unknown) {
      console.error("Error loading the paths:", error);
      addToastMessage({
        severity: "error",
        summary: "Paths not loaded",
        detail: getErrorMessage(error, "The paths of the text could not be loaded."),
        life: 8000,
      });

      return;
    }

    const shortenedPaths: NodeAncestry[] = ancestries
      .filter((a) => a.length > 0)
      .map((nodeAncestry: NodeAncestry) => [nodeAncestry[nodeAncestry.length - 1]]);

    paths.value = shortenedPaths;
  },
  { immediate: true },
);
</script>

<template>
  <Panel
    class="metadata-container mb-4"
    toggleable
    collapsed
    :toggle-button-props="{
      severity: 'secondary',
      title: 'Expand or collapse',
      rounded: true,
      text: true,
    }"
  >
    <template #header>
      <div class="header flex items-center gap-2">
        <i class="icon-info" aria-hidden="true"></i>
        Metadata
      </div>
    </template>
    <template #toggleicon="{ collapsed }">
      <i :class="`icon-chevron-${collapsed ? 'down' : 'up'}`"></i>
    </template>
    <FormPropertiesSection v-if="fields.length > 0" v-model="properties" :fields="fields" mode="edit" class="mb-4" />

    <div class="mb-4">
      <div class="flex items-center gap-4">
        <InputText
          id="uuid"
          aria-label="Text UUID"
          :disabled="true"
          :value="props.contentUuid"
          class="flex-auto w-full"
          size="small"
          spellcheck="false"
        />
        <Button
          icon="icon-copy"
          severity="secondary"
          size="small"
          aria-label="Copy UUID"
          title="Copy UUID"
          class="w-8! h-8!"
          @click="handleCopy"
        />
      </div>
      <small>Text UUID</small>
    </div>

    <Fieldset legend="Ancestry path" toggleable>
      <template #toggleicon="{ collapsed }">
        <span :class="`icon-chevron-${collapsed ? 'down' : 'up'}`"></span>
      </template>
      <div class="flex justify-center items-center">
        <HierarchyBreadcrumbs v-for="(path, index) in paths" :key="index" :path="path" />
      </div>
    </Fieldset>

    <ReferrerCountHint :node="savedContent" class="mb-2" />
    <NodeHistoryLine :node="savedContent" class="mb-4" />
  </Panel>
</template>

<style scoped>
.metadata-container {
  outline: 1px solid var(--p-primary-color);
}

.header {
  font-weight: var(--p-panel-title-font-weight);
}
</style>
