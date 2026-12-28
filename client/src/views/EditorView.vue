<script setup lang="ts">
import { computed, watch } from "vue";
import { RouteLocationNormalizedLoaded, useRoute } from "vue-router";
import { useTitle } from "@vueuse/core";
import EditorError from "../components/EditorError.vue";
import EditorLayout from "../components/EditorLayout.vue";
import LoadingSpinner from "../components/LoadingSpinner.vue";
import PageOverlay from "../components/PageOverlay.vue";
import TextContentEditor from "../components/TextContentEditor.vue";
import { ContentMedium } from "../models/types.ts";
import { useContentSession } from "../composables/useContentSession.ts";
import { useConfigStore } from "../store/config.ts";
import { getClassifierRef, getContentMedium } from "../utils/helper/modelHelper.ts";

const route: RouteLocationNormalizedLoaded = useRoute();
const uuid = computed<string>(() => route.params.uuid as string);

const { getModelContext } = useConfigStore();

const { content, isLoading, loadError, load } = useContentSession();

/** The type of the loaded Content */
const classifierRef = computed<string | null>(() => (content.value ? getClassifierRef(getModelContext(), content.value) : null));

/** The medium of the loaded Content, which decides its editor */
const medium = computed<ContentMedium | undefined>(() =>
  classifierRef.value ? getContentMedium(getModelContext(), classifierRef.value) : undefined,
);

/** The name of the Content's type for the user, e.g. `Letter` */
const typeName = computed<string>(
  () =>
    (classifierRef.value ? getModelContext().model.getNode(classifierRef.value)?.name : undefined) ??
    content.value?.nodeLabels.at(-1) ??
    "item",
);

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
      <template #editor>
        <div class="m-auto flex max-w-md flex-col items-center gap-3 text-center text-(--p-text-muted-color)">
          <i class="icon-alert-triangle text-3xl" aria-hidden="true" />
          <p v-if="medium">
            This {{ typeName }} can't be edited, since there is no editor for its medium "{{ medium }}" yet. You can still edit
            and save its metadata.
          </p>
          <p v-else>
            This {{ typeName }} can't be edited, since its type has no medium configured. You can still edit and save its
            metadata.
          </p>
        </div>
      </template>
    </EditorLayout>
  </template>
</template>

<style>
.highlight,
.highlight * {
  background-color: yellow !important;
}
</style>
