<script setup lang="ts">
import Button from "primevue/button";

defineProps<{
  /** Disables save and cancel, e.g. while a save is running. */
  disabled: boolean;
  /** Disables only save and tells why, e.g. while the document has parse errors that saving would write. */
  saveBlockedReason?: string;
}>();

const emit = defineEmits<{ save: []; cancel: [] }>();
</script>

<template>
  <div class="editor-button-container flex justify-center gap-4 p-4">
    <Button
      aria-label="Save changes"
      :title="saveBlockedReason ?? 'Save changes'"
      :disabled="disabled || !!saveBlockedReason"
      :loading="disabled"
      @click="emit('save')"
      >Save</Button
    >
    <Button severity="secondary" title="Discard changes" aria-label="Cancel changes" :disabled="disabled" @click="emit('cancel')">
      Cancel
    </Button>
    <slot />
  </div>
</template>
