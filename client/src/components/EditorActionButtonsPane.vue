<script setup lang="ts">
import Button from "primevue/button";

const isDevelopment: boolean = import.meta.env.DEV;

defineProps<{
  /** Disables save and cancel, e.g. while a save is running. */
  disabled: boolean;
  /** Disables only save and tells why, e.g. while the document has parse errors that saving would write. */
  saveBlockedReason?: string;
}>();

const emit = defineEmits(["save", "cancel", "log-json", "log-text"]);

function handleSave(): void {
  emit("save");
}

function handleLogJson() {
  emit("log-json");
}

function handleLogText() {
  emit("log-text");
}

function handleCancel(): void {
  emit("cancel");
}
</script>

<template>
  <div class="editor-button-container flex justify-center gap-4 p-4">
    <Button
      aria-label="Save changes"
      :title="saveBlockedReason ?? 'Save changes'"
      :disabled="disabled || !!saveBlockedReason"
      :loading="disabled"
      @click="handleSave"
      >Save</Button
    >
    <Button severity="secondary" title="Discard changes" aria-label="Cancel changes" :disabled="disabled" @click="handleCancel">
      Cancel
    </Button>
    <Button v-if="isDevelopment" aria-label="Log doc" title="Log doc" severity="info" @click="handleLogJson">JSON</Button>

    <Button v-if="isDevelopment" aria-label="Log text" title="Log text" severity="info" @click="handleLogText">Text</Button>
  </div>
</template>

<style scoped></style>
