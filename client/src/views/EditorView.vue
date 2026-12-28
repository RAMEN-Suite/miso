<script setup lang="ts">
import { computed, watch } from "vue";
import { RouteLocationNormalizedLoaded, useRoute } from "vue-router";
import { useTitle } from "@vueuse/core";
import EditorError from "../components/EditorError.vue";
import EditorLayout from "../components/EditorLayout.vue";
import LoadingSpinner from "../components/LoadingSpinner.vue";
import PageOverlay from "../components/PageOverlay.vue";
import TextContentEditor from "../components/TextContentEditor.vue";
import { ContentMedium, ModelContext } from "../models/types.ts";
import { useContentSession } from "../composables/useContentSession.ts";
import { useConfigStore } from "../store/config.ts";
import { getClassifierRef, getContentMedium } from "../utils/helper/modelHelper.ts";

const route: RouteLocationNormalizedLoaded = useRoute();
const uuid = computed<string>(() => route.params.uuid as string);

const { getModelContext } = useConfigStore();

const { content, isLoading, loadError, load } = useContentSession();

/** The medium of the loaded Content, which decides its editor */
const medium = computed<ContentMedium | undefined>(() => {
  const context: ModelContext = getModelContext();
  const classifierRef: string | null = content.value ? getClassifierRef(context, content.value) : null;

  return classifierRef ? getContentMedium(context, classifierRef) : undefined;
});

useTitle(computed(() => `Text | ${content.value?.nodeLabels.join(", ") ?? ""}`));

watch(uuid, (current: string) => void load(current), { immediate: true });
</script>

<template>
  <PageOverlay v-if="isLoading">
    <LoadingSpinner />
  </PageOverlay>
  <EditorError v-else-if="loadError" :uuid="uuid" :error="loadError" />
  <template v-else-if="content">
    <TextContentEditor v-if="medium === 'text'" :key="uuid" />
    <EditorLayout v-else>
      <p class="m-auto text-center text-(--p-text-muted-color)">This item can't be edited here yet.</p>
    </EditorLayout>
  </template>
</template>

<style>
.highlight,
.highlight * {
  background-color: yellow !important;
}
</style>
