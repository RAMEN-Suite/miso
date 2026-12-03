<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from "vue";
import Button from "primevue/button";
import Textarea from "primevue/textarea";
import { ContentNode, ModelAttribute, NodeTypeOption } from "../models/types";
import FormPropertiesSection from "./FormPropertiesSection.vue";
import { useConfigStore } from "../store/config";
import { createContentNode } from "../config/ramen";
import { validateValue } from "../utils/helper/modelHelper";
import { getMediumAttributeName } from "../config/medium";

const props = defineProps<{
  /** The type of the new Content */
  nodeType: NodeTypeOption;
  /** The label of the submit button, e.g. "Create" or "Add" */
  submitLabel: string;
  /** Locks the form while the submitted Content is being saved */
  loading?: boolean;
  /** Shows a "Go back" button, which emits `cancel` */
  cancelable?: boolean;
}>();

const emit = defineEmits<{
  /** The new Content, with its line breaks replaced by spaces */
  (e: "submit", content: ContentNode): void;
  (e: "cancel"): void;
}>();

const { getContentAttributes, getModelContext } = useConfigStore();

const form = useTemplateRef<HTMLElement>("form");

const newContentNode = ref<ContentNode>(createContentNode(props.nodeType));
// The text has its own input below the form
const contentFields = computed<ModelAttribute[]>(() =>
  getContentAttributes(newContentNode.value).filter(
    (field) => field.attribute.name !== getMediumAttributeName(getModelContext(), newContentNode.value),
  ),
);

const inputIsValid = computed<boolean>(
  () =>
    newContentNode.value.properties.text.trim().length > 0 &&
    contentFields.value.every(
      (field) => validateValue(getModelContext(), field, newContentNode.value.properties[field.attribute.name]).length === 0,
    ),
);

onMounted(focusFirstInput);

/**
 * Focuses the first enabled input or textarea of the form (a property, else the text) and marks it `autofocus`, so a
 * dialog opening around the form focuses it as well.
 *
 * @returns {void} This function does not return any value.
 */
function focusFirstInput(): void {
  const input: HTMLElement | null | undefined = form.value?.querySelector<HTMLElement>(
    'input:not([type="hidden"]):not(:disabled), textarea:not(:disabled)',
  );

  if (input) {
    input.setAttribute("autofocus", "");
    input.focus();
  }
}

/**
 * Emits the new Content with its line breaks replaced by spaces.
 *
 * @returns {void} This function does not return any value.
 */
function handleSubmit(): void {
  if (!inputIsValid.value || props.loading) {
    return;
  }

  const text: string = newContentNode.value.properties.text.replace(/(\r\n|\n|\r)/g, " ");

  emit("submit", { ...newContentNode.value, properties: { ...newContentNode.value.properties, text } });
}
</script>

<template>
  <div ref="form" class="form-container flex flex-col gap-4">
    <div class="form-body flex flex-col gap-3">
      <FormPropertiesSection v-model="newContentNode.properties" :fields="contentFields" mode="edit" :disabled="loading" />
      <Textarea
        id="text-input"
        v-model="newContentNode.properties.text"
        class="text-input w-full"
        rows="6"
        placeholder="Add some text"
        :disabled="loading"
      />
    </div>
    <div class="form-footer flex justify-center gap-2">
      <Button
        :disabled="!inputIsValid || loading"
        :loading="loading"
        :label="submitLabel"
        icon="icon-plus"
        @click="handleSubmit"
      />
      <Button
        v-if="cancelable"
        label="Go back"
        icon="icon-arrow-left"
        severity="secondary"
        :disabled="loading"
        @click="emit('cancel')"
      />
    </div>
  </div>
</template>

<style scoped>
.form-container {
  min-width: 350px;
  flex-grow: 1;
  min-height: 0;
}

.form-body {
  flex-grow: 1;
  min-height: 0;
  overflow-y: auto;
}

/* Fills the space the properties leave, at least its rows */
.text-input {
  flex-grow: 1;
}

.form-footer {
  flex-shrink: 0;
}
</style>
