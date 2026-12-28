<script setup lang="ts">
import { computed, onScopeDispose, ref, useTemplateRef } from "vue";
import { useRouter } from "vue-router";
import { useDebounceFn, useInfiniteScroll } from "@vueuse/core";
import Button from "primevue/button";
import ConfirmPopup from "primevue/confirmpopup";
import InputText from "primevue/inputtext";
import { useConfirm } from "primevue/useconfirm";
import { EntityNode, NodeTypeOption, PaginationResult } from "../models/types";
import { BASE_NODE_REF } from "../config/ramen";
import { FETCH_DELAY } from "../config/constants";
import { useAppStore } from "../store/app";
import { useConfigStore } from "../store/config";
import { useDeleteEntity } from "../composables/useDeleteEntity";
import { getErrorMessage } from "../utils/helper/error";
import EntityListItem from "../components/EntityListItem.vue";
import EntityTypeFilterPopover from "../components/EntityTypeFilterPopover.vue";
import HierarchySidebar from "../components/HierarchySidebar.vue";
import LoadingSpinner from "../components/LoadingSpinner.vue";

/** Formats the counts in the footer with the user's thousands separator, like the hierarchy columns */
const COUNT_FORMAT = new Intl.NumberFormat();

/** Entities fetched per page */
const PAGE_SIZE: number = 50;

/** Distance (in px) to the end of the list below which the next page is fetched */
const NEXT_PAGE_SCROLL_DISTANCE: number = 25;

const router = useRouter();
const confirm: ReturnType<typeof useConfirm> = useConfirm();

const { api, addToastMessage } = useAppStore();
const { getNodeTypeOptions } = useConfigStore();
const { isDeleting, deleteEntity } = useDeleteEntity();

const scrollPane = useTemplateRef<HTMLDivElement>("scroll-pane");
const filterPopover = useTemplateRef<InstanceType<typeof EntityTypeFilterPopover>>("filter-popover");

const isSidebarCollapsed = ref<boolean>(false);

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
/** The Entity the deletion confirmation is open for */
const entityPendingDeletion = ref<EntityNode | null>(null);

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
 * Deletes the Entity of the open confirmation and removes it from the list.
 *
 * @param {() => void} closePopup - Closes the confirmation popup.
 * @returns {Promise<void>} Resolves when the deletion is done.
 */
async function handleConfirmDeletion(closePopup: () => void): Promise<void> {
  const entity: EntityNode | null = entityPendingDeletion.value;

  if (!entity || !(await deleteEntity(entity))) {
    return;
  }

  entities.value = entities.value.filter((listed) => listed.properties.uuid !== entity.properties.uuid);
  totalRecords.value--;
  entityPendingDeletion.value = null;
  closePopup();
}

/**
 * Selects the Entity and opens the deletion confirmation next to its delete button.
 *
 * @param {EntityNode} entity - The Entity.
 * @param {Event} event - The click, used to anchor the popup.
 * @returns {void} This function does not return a value.
 */
function handleDeleteClick(entity: EntityNode, event: Event): void {
  if (isDeleting.value) {
    return;
  }

  selectedUuid.value = entity.properties.uuid;
  entityPendingDeletion.value = entity;

  confirm.require({
    group: "entity-list-delete",
    target: event.currentTarget as HTMLElement,
    message: `Delete “${entity.properties.label}”? This can't be undone.`,
  });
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
</script>

<template>
  <div class="page flex h-full">
    <HierarchySidebar v-model:collapsed="isSidebarCollapsed" />
    <div class="list-container flex flex-col grow min-w-0 h-full p-1">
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
            :disabled="isDeleting"
            @select="selectedUuid = entity.properties.uuid"
            @open="openEntity(entity)"
            @delete="handleDeleteClick(entity, $event)"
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

    <ConfirmPopup group="entity-list-delete">
      <template #container="{ message, acceptCallback }">
        <div class="delete-confirmation">
          <span>{{ message.message }}</span>
          <Button
            icon="icon-trash-2"
            label="Delete"
            severity="danger"
            size="small"
            :loading="isDeleting"
            :disabled="isDeleting"
            @click="handleConfirmDeletion(acceptCallback)"
          />
        </div>
      </template>
    </ConfirmPopup>
  </div>
</template>

<style scoped>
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

.delete-confirmation {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem;
}
</style>
