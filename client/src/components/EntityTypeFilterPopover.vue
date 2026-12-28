<script setup lang="ts">
import { ref, useId, useTemplateRef } from "vue";
import Popover from "primevue/popover";
import Button from "primevue/button";
import Checkbox from "primevue/checkbox";
import { NodeTypeOption } from "../models/types";
import { resolveNodeIcon } from "../config/icons";
import RAMENNodeIcon from "./RAMENNodeIcon.vue";

const props = defineProps<{
  /** The Entity types to choose from */
  types: NodeTypeOption[];
  /** Classifier refs of the applied types */
  selected: string[];
}>();

const emit = defineEmits<{
  apply: [selected: string[]];
  clear: [];
}>();

const popover = useTemplateRef<InstanceType<typeof Popover>>("popover");

const instanceId: string = useId();

/** Working copy of the selection, committed on "Apply" */
const draft = ref<string[]>([]);

/**
 * Commits the draft and closes the popover.
 *
 * @returns {void} This function does not return a value.
 */
function handleApply(): void {
  emit("apply", [...draft.value]);

  popover.value?.hide();
}

/**
 * Selects every type again and closes the popover. The reset itself is handed to the caller.
 *
 * @returns {void} This function does not return a value.
 */
function handleClear(): void {
  emit("clear");

  popover.value?.hide();
}

/**
 * Seeds the draft with the applied selection when the popover opens.
 *
 * @returns {void} This function does not return a value.
 */
function handleShow(): void {
  draft.value = [...props.selected];
}

function toggle(event: Event): void {
  popover.value?.toggle(event);
}

defineExpose({ toggle });
</script>

<template>
  <Popover ref="popover" @show="handleShow">
    <div class="panel flex flex-col gap-2 p-2">
      <div class="flex gap-1 flex-wrap">
        <div
          v-for="type in props.types"
          :key="type.classifierRef"
          class="type-checkbox flex items-center gap-2"
          :title="`${draft.includes(type.classifierRef) ? 'Deselect' : 'Select'} ${type.name}`"
        >
          <Checkbox
            v-model="draft"
            :input-id="`${instanceId}-${type.classifierRef}`"
            :value="type.classifierRef"
            :style="{ display: 'none' }"
          />
          <!-- eslint-disable-next-line vuejs-accessibility/label-has-for -- Eslint config does not recognize PrimeVue's component -->
          <label :for="`${instanceId}-${type.classifierRef}`" class="flex gap-1 items-center"
            ><RAMENNodeIcon :spec="resolveNodeIcon(type)" /><span>{{ type.name }}</span></label
          >
        </div>
      </div>

      <div class="footer flex justify-between">
        <Button
          label="Clear all"
          icon="icon-filter-x"
          title="Show all types"
          severity="secondary"
          size="small"
          @click="handleClear"
        />
        <Button
          label="Apply"
          icon="icon-check"
          title="Apply filters"
          severity="primary"
          size="small"
          :disabled="draft.length === 0"
          @click="handleApply"
        />
      </div>
    </div>
  </Popover>
</template>

<style scoped>
.panel {
  min-width: 20rem;
  max-width: 34rem;
}

/* Like the type checkboxes of the hierarchy filter */
.type-checkbox {
  --primary: var(--p-primary-color);
  --tint: color-mix(in srgb, var(--p-primary-300) 12%, transparent);
  --tint-strong: color-mix(in srgb, var(--p-primary-300) 20%, transparent);

  border: 1px solid var(--p-content-border-color);
  border-radius: 5px;
  padding: 0.25rem 0.5rem;
  user-select: none;
  transition:
    background-color 0.15s,
    border-color 0.15s,
    color 0.15s;

  &,
  & :deep(*) {
    cursor: pointer;
  }

  &:hover {
    background: var(--p-content-hover-background);
  }

  &:has(input:checked) {
    border-color: var(--primary);
    background: var(--tint);
    color: var(--primary);

    &:hover {
      background: var(--tint-strong);
    }
  }
}
</style>
