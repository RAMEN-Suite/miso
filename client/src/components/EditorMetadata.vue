<script setup lang="ts">
import Panel from "primevue/panel";
import { ContentNode, ModelAttribute } from "../models/types.ts";
import FormPropertiesSection from "./FormPropertiesSection.vue";
import NodeHistoryLine from "./NodeHistoryLine.vue";
import ParentCountHint from "./ParentCountHint.vue";
import ReferrerCountHint from "./ReferrerCountHint.vue";

/** The properties of the Content, edited in place and saved with the editor's save */
const properties = defineModel<Record<string, unknown>>("properties", { required: true });

defineProps<{
  /** The Content's properties to edit, without the text body */
  fields: ModelAttribute[];
  /** The Content as last saved, for its created and modified times */
  savedContent: ContentNode;
}>();
</script>

<template>
  <Panel
    class="metadata-container mb-4"
    toggleable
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

    <div class="flex items-center gap-3 mb-2">
      <ParentCountHint v-if="(savedContent.meta?.parentCount ?? 0) > 0" :node="savedContent" />
      <ReferrerCountHint v-if="(savedContent.meta?.referrerCount ?? 0) > 0" :node="savedContent" />
    </div>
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
