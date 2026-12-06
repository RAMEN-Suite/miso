<script setup lang="ts">
import { computed, onMounted, type Component } from "vue";
import { RouteLocationNormalized, useRoute } from "vue-router";
import { useAppStore } from "./store/app";
import { resolveLayout } from "./config/layouts";
import ApiError from "./errors/api.error";
import ConfigValidationError from "./errors/configValidation.error";
import NetworkError from "./errors/network.error";
import ConfigErrorView from "./views/ConfigErrorView.vue";
import LoadingSpinner from "./components/LoadingSpinner.vue";
import DynamicDialog from "primevue/dynamicdialog";
import Toast from "primevue/toast";
import { ToastServiceMethods, useToast } from "primevue";
import { useHotkey } from "@tanstack/vue-hotkeys";

const { error: appError, isFetching: isAppFetching, initializeApp, openModals, registerToast } = useAppStore();
const toast: ToastServiceMethods = useToast();
const route: RouteLocationNormalized = useRoute();

const layoutComponent = computed<Component>(() => resolveLayout(route.meta.layout));

// Esc closes only the topmost modal. Skipped when an element inside it (e.g. an open dropdown) already handled the key,
//so Esc handlers inside modals must call `preventDefault()`.
useHotkey("Escape", () => openModals.value.at(-1)?.close(), {
  enabled: () => openModals.value.length > 0,
  ignoreDefaultPrevented: true,
});

onMounted(async () => {
  registerToast(toast);

  await initializeApp();
});
</script>

<template>
  <LoadingSpinner v-if="isAppFetching" />
  <component :is="layoutComponent" v-else-if="!appError">
    <RouterView />
  </component>
  <ConfigErrorView v-else-if="appError instanceof ConfigValidationError" :findings="appError.findings" />
  <div v-else class="p-6 flex flex-col gap-3 max-w-4xl">
    <p v-if="appError instanceof NetworkError">The server is not reachable. Reload the page please.</p>
    <p v-else-if="appError instanceof ApiError && appError.code === 'database-unavailable'">
      The connection to the database could not be established. Reload the page please.
    </p>
    <template v-else-if="appError instanceof ApiError">
      <p>The app could not be started: {{ appError.message }}</p>
      <p class="text-sm text-gray-600">
        Error <code>{{ appError.code }}</code><span v-if="appError.requestId"
          >, request <code>{{ appError.requestId }}</code></span
        >
      </p>
      <ul v-if="appError.causes.length > 0" class="text-sm text-gray-600 list-disc pl-5">
        <li v-for="(cause, index) in appError.causes" :key="index">
          {{ cause.name }}<template v-if="cause.code"> ({{ cause.code }})</template>: {{ cause.message }}
        </li>
      </ul>
    </template>
    <p v-else>The app could not be started: {{ appError.message }} Reload the page please.</p>
  </div>
  <DynamicDialog />
  <Toast />
</template>

<style scoped></style>
