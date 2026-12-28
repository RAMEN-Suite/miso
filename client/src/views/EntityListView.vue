<script setup lang="ts">
import { computed, onScopeDispose, ref, useTemplateRef } from "vue";
import { useRouter } from "vue-router";
import { useDebounceFn, useInfiniteScroll } from "@vueuse/core";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Splitter from "primevue/splitter";
import SplitterPanel from "primevue/splitterpanel";
import { EntityNode, NodeTypeOption, PaginationResult } from "../models/types";
import { BASE_NODE_REF } from "../config/ramen";
import { FETCH_DELAY } from "../config/constants";
import { useAppStore } from "../store/app";
import { useConfigStore } from "../store/config";
import { getErrorMessage } from "../utils/helper/error";
import EntityFocusPane from "../components/EntityFocusPane.vue";
import EntityListItem from "../components/EntityListItem.vue";
import EntityTypeFilterPopover from "../components/EntityTypeFilterPopover.vue";
import LoadingSpinner from "../components/LoadingSpinner.vue";

/** Formats the counts in the footer with the user's thousands separator, like the hierarchy columns */
const COUNT_FORMAT = new Intl.NumberFormat();

/** Entities fetched per page */
const PAGE_SIZE: number = 50;

/** Distance (in px) to the end of the list below which the next page is fetched */
const NEXT_PAGE_SCROLL_DISTANCE: number = 25;

const router = useRouter();

const { api, addToastMessage } = useAppStore();
const { getNodeTypeOptions } = useConfigStore();

const scrollPane = useTemplateRef<HTMLDivElement>("scroll-pane");
const filterPopover = useTemplateRef<InstanceType<typeof EntityTypeFilterPopover>>("filter-popover");

const entityTypes: NodeTypeOption[] = getNodeTypeOptions(BASE_NODE_REF.Entity);

const search = ref<string>("");
/** Classifier refs of the listed types */
const selectedTypes = ref<string[]>(entityTypes.map((type) => type.classifierRef));

const entities = ref<EntityNode[]>([]);
const totalRecords = ref<number>(0);
const isLoading = ref<boolean>(false);
/** Whether the first page is being fetched, i.e. the shown list is stale */
const isReloading = ref<boolean>(false);

const selectedUuid = ref<string | null>(null);

const isFilterActive = computed<boolean>(() => selectedTypes.value.length < entityTypes.length);

const hasMore = computed<boolean>(() => entities.value.length < totalRecords.value);

const countLabel = computed<string>(
  () => `${COUNT_FORMAT.format(entities.value.length)} of ${COUNT_FORMAT.format(totalRecords.value)}`,
);

let controller: AbortController | null = null;

onScopeDispose(() => controller?.abort());

useInfiniteScroll(scrollPane, () => fetchPage(false), {
  distance: NEXT_PAGE_SCROLL_DISTANCE,
  canLoadMore: () => hasMore.value && !isLoading.value,
});

const debouncedFetchFirstPage = useDebounceFn(() => fetchPage(true), FETCH_DELAY);

void fetchPage(true);

/**
 * Fetches a page of the Entities matching the search and the types. A newer request aborts a running one. With every
 * type selected, the base Entity is searched, so Entities of types the model doesn't know are listed too.
 *
 * @param {boolean} replace - Whether to start over with the first page, or append the next one.
 * @returns {Promise<void>} Resolves when the page is applied, discarded or the failure is shown.
 */
async function fetchPage(replace: boolean): Promise<void> {
  controller?.abort();
  controller = new AbortController();

  const { signal } = controller;

  isLoading.value = true;
  isReloading.value = replace;

  try {
    const { data, pagination }: PaginationResult<EntityNode[]> = (await api.searchNodes(
      {
        classifierRefs: isFilterActive.value ? selectedTypes.value : [BASE_NODE_REF.Entity],
        search: search.value,
        order: "asc",
        limit: PAGE_SIZE,
        offset: replace ? 0 : entities.value.length,
      },
      signal,
    )) as PaginationResult<EntityNode[]>;

    if (signal.aborted) {
      return;
    }

    if (replace) {
      entities.value = data;
      selectedUuid.value = null;
    } else {
      // Offset pagination can return an Entity twice if the data changed between two pages
      const listedUuids = new Set<string>(entities.value.map((entity) => entity.properties.uuid));

      entities.value.push(...data.filter((entity) => !listedUuids.has(entity.properties.uuid)));
    }

    // An empty page ends the list even if the total says otherwise (Entities removed in the meantime)
    totalRecords.value = data.length > 0 ? pagination.totalRecords : entities.value.length;
  } catch (error: unknown) {
    if (signal.aborted) {
      return;
    }

    console.error("Error loading the entities:", error);
    addToastMessage({
      severity: "error",
      summary: "List not loaded",
      detail: getErrorMessage(error, "The entities could not be loaded."),
      life: 8000,
    });
  } finally {
    if (!signal.aborted) {
      isLoading.value = false;
      isReloading.value = false;
    }
  }
}

/**
 * Applies the chosen types and reloads the list.
 *
 * @param {string[]} types - Classifier refs of the chosen types.
 * @returns {void} This function does not return a value.
 */
function handleApplyTypes(types: string[]): void {
  selectedTypes.value = types;

  void fetchPage(true);
}

/**
 * Lists every type again.
 *
 * @returns {void} This function does not return a value.
 */
function handleClearTypes(): void {
  handleApplyTypes(entityTypes.map((type) => type.classifierRef));
}

/**
 * Shows the properties saved in the focus pane in the Entity's row.
 *
 * @param {EntityNode} saved - The Entity as the server returned it.
 * @returns {void} This function does not return a value.
 */
function handleEntitySaved(saved: EntityNode): void {
  const listed: EntityNode | undefined = entities.value.find((entity) => entity.properties.uuid === saved.properties.uuid);

  if (listed) {
    listed.properties = saved.properties;
    listed.nodeLabels = saved.nodeLabels;
    listed.classifierRef = saved.classifierRef;
    listed.fingerprint = saved.fingerprint;
  }
}

/**
 * Opens the Entity on its own page.
 *
 * @param {EntityNode} entity - The Entity.
 * @returns {Promise<void>} Resolves once navigated.
 */
async function openEntity(entity: EntityNode): Promise<void> {
  await router.push(`/entities/${entity.properties.uuid}`);
}

/**
 * Removes a deleted Entity from the list and the focus pane.
 *
 * @param {string} uuid - UUID of the deleted Entity.
 * @returns {void} This function does not return a value.
 */
function removeEntity(uuid: string): void {
  entities.value = entities.value.filter((entity) => entity.properties.uuid !== uuid);
  totalRecords.value--;

  if (selectedUuid.value === uuid) {
    selectedUuid.value = null;
  }
}
</script>

<template>
  <div class="page h-full">
    <Splitter
      class="h-full"
      :gutter-size="1"
      :pt="{
        gutter: {
          class: 'hairline-gutter',
          // Replaces the style PrimeVue derives from `gutter-size`, so the width has to be repeated here
          style: { width: '1px', zIndex: 'var(--z-index-gutter)' },
        },
      }"
    >
      <SplitterPanel :size="70" class="overflow-hidden">
        <div class="list-container flex flex-col h-full">
          <div class="header flex gap-1">
            <InputText
              v-model="search"
              size="small"
              class="search-input w-full"
              spellcheck="false"
              placeholder="Search..."
              title="Filter by name"
              @update:model-value="debouncedFetchFirstPage"
            />
            <Button size="small" severity="secondary" text title="Filter by type" class="shrink-0" @click="filterPopover?.toggle">
              <i class="icon-filter" :class="{ 'filter-active': isFilterActive }" />
            </Button>
          </div>
          <EntityTypeFilterPopover
            ref="filter-popover"
            :types="entityTypes"
            :selected="selectedTypes"
            @apply="handleApplyTypes"
            @clear="handleClearTypes"
          />

          <div class="content-wrapper">
            <LoadingSpinner v-if="isReloading" :size="20" color="grey" />
            <div ref="scroll-pane" class="content scrollbar-on-demand" :class="{ 'is-stale': isReloading }">
              <EntityListItem
                v-for="entity in entities"
                :key="entity.properties.uuid"
                :entity="entity"
                :selected="selectedUuid === entity.properties.uuid"
                @select="selectedUuid = entity.properties.uuid"
                @open="openEntity(entity)"
              />
              <div v-if="isLoading && !isReloading" class="text-center" title="More data are loading...">
                <span class="icon-loader-circle animate-spin"></span>
              </div>
              <p v-if="!isLoading && entities.length === 0" class="empty-hint text-center text-sm italic">No entities found.</p>
            </div>
          </div>

          <div class="footer">
            <div class="count">{{ countLabel }}</div>
          </div>
        </div>
      </SplitterPanel>
      <SplitterPanel :size="30" class="overflow-y-auto">
        <EntityFocusPane :uuid="selectedUuid" @saved="handleEntitySaved" @deleted="removeEntity" />
      </SplitterPanel>
    </Splitter>
  </div>
</template>

<style scoped>
/* Blank space on the left, the list in the middle, the focus pane on the right */
.list-container {
  max-width: 56rem;
  margin: 0 auto;
  padding: 0.5rem 1rem 0.25rem 3rem;
}

/* The panes are separated by hairlines, the splitter needs no frame of its own */
.page :deep(.p-splitter) {
  border: none;
  border-radius: 0;
}

/* A 1px line with a wider invisible grab area, like in the hierarchy view */
.page :deep(.hairline-gutter) {
  position: relative;
  background-color: var(--p-content-border-color);
  transition: background-color 150ms;

  &::after {
    content: "";
    position: absolute;
    inset: 0 -3px;
  }

  &:hover {
    background-color: var(--p-primary-color);
  }

  .p-splitter-gutter-handle {
    display: none;
  }
}

.header {
  margin-bottom: 0.375rem;
}

.filter-active {
  color: var(--p-primary-color);
}

/* Underline only, like the search field of the hierarchy columns */
.search-input {
  border-top: none;
  border-right: none;
  border-left: none;
  border-radius: 0;
  background-color: transparent;
  box-shadow: none;
}

.content-wrapper {
  position: relative;
  display: flex;
  flex-grow: 1;
  min-height: 0;
}

.content {
  overflow-y: auto;
  overflow-x: hidden;
  flex-grow: 1;
}

/* Stale listing shown behind the spinner while the list reloads */
.is-stale {
  opacity: 0.4;
  pointer-events: none;
}

.empty-hint {
  color: var(--p-text-muted-color);
}

/* Like Finder's status bar */
.footer {
  padding-top: 0.25rem;

  .count {
    font-size: 0.75rem;
    text-align: center;
    color: var(--p-text-muted-color);
  }
}
</style>
