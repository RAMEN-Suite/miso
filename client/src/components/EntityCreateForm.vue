<script setup lang="ts">
import { computed, ref } from "vue";
import Button from "primevue/button";
import { EntityNode, ModelAttribute, NodeTypeOption } from "../models/types";
import FormPropertiesSection from "./FormPropertiesSection.vue";
import CollectionLabelInput from "./CollectionLabelInput.vue";
import { useConfigStore } from "../store/config";
import { createEntityNode } from "../config/ramen";
import { validateValue } from "../utils/helper/modelHelper";

const props = defineProps<{
  /** The type of the new Entity */
  nodeType: NodeTypeOption;
}>();

const emit = defineEmits<{
  /** The new Entity with a trimmed label, unsaved: it is saved together with whatever refers to it */
  (e: "submit", entity: EntityNode): void;
  (e: "cancel"): void;
}>();

const { getEntityAttributes, getModelContext } = useConfigStore();

const newEntityNode = ref<EntityNode>(createEntityNode(props.nodeType));
// The label has its own input above the form
const entityFields = computed<ModelAttribute[]>(() =>
  getEntityAttributes(newEntityNode.value).filter((field) => field.attribute.name !== "label"),
);

const inputIsValid = computed<boolean>(
  () =>
    newEntityNode.value.properties.label.trim().length > 0 &&
    entityFields.value.every(
      (field) => validateValue(getModelContext(), field, newEntityNode.value.properties[field.attribute.name]).length === 0,
    ),
);

/**
 * Emits the new Entity with a trimmed label.
 *
 * @returns {void} This function does not return any value.
 */
function handleSubmit(): void {
  if (!inputIsValid.value) {
    return;
  }

  emit("submit", {
    ...newEntityNode.value,
    properties: { ...newEntityNode.value.properties, label: newEntityNode.value.properties.label.trim() },
  });
}
</script>

<template>
  <div class="form-container flex flex-col gap-4 py-2">
    <!-- eslint-disable vuejs-accessibility/no-autofocus -- Intended initial focus inside the form -->
    <CollectionLabelInput
      v-model:label="newEntityNode.properties.label"
      :placeholder="`Provide a ${nodeType.name} label`"
      autofocus
    />
    <!-- eslint-enable vuejs-accessibility/no-autofocus -->

    <div class="form-body flex flex-col gap-1 px-1">
      <FormPropertiesSection v-model="newEntityNode.properties" :fields="entityFields" mode="edit" />
    </div>

    <div class="form-footer flex justify-center gap-2">
      <Button :disabled="!inputIsValid" label="Add" icon="icon-plus" @click="handleSubmit" />
      <Button label="Go back" icon="icon-arrow-left" severity="secondary" @click="emit('cancel')" />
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
  scrollbar-gutter: stable;
}

.form-footer {
  flex-shrink: 0;
}
</style>
