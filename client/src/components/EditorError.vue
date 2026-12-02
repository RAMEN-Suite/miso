<script setup lang="ts">
import { computed } from "vue";
import Button from "primevue/button";
import ApiError from "../errors/api.error";
import { getErrorMessage } from "../utils/helper/error";

const props = defineProps<{
  uuid: string;
  /** Why the text can't be shown */
  error: Error;
}>();

const isNotFound = computed<boolean>(() => props.error instanceof ApiError && props.error.code === "not-found");
</script>

<template>
  <div class="error-container flex flex-col justify-center items-center gap-6">
    <div v-if="isNotFound" class="text">A text with UUID {{ uuid }} does not exist :/</div>
    <div v-else class="text">The text could not be loaded: {{ getErrorMessage(error, "unknown error") }}</div>
    <RouterLink to="/">
      <Button aria-label="Home">Go to overview</Button>
    </RouterLink>
  </div>
</template>

<style scoped>
.error-container {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
}
</style>
