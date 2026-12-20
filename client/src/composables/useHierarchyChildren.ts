import { computed, MaybeRefOrGetter, onScopeDispose, Ref, toValue } from "vue";
import { useAppStore } from "../store/app";
import {
  HierarchyEntry,
  HierarchyFilters,
  HierarchyNode,
  HierarchyScope,
  HierarchySort,
  LevelState,
  ModelContext,
  PaginationResult,
} from "../models/types";
import { useConfigStore } from "../store/config";
import { getBaseNodeLabel } from "../utils/helper/modelHelper";
import ApiError from "../errors/api.error";
import { getErrorMessage } from "../utils/helper/error";

export interface UseHierarchyChildrenOptions {
  filters: MaybeRefOrGetter<HierarchyFilters>;
  sort: MaybeRefOrGetter<HierarchySort>;
}

/**
 * A listed node as a column entry, with its base label cached.
 *
 * @param {ModelContext} context - The model context.
 * @param {HierarchyNode} node - The node.
 * @returns {HierarchyEntry} The column entry.
 */
export function toHierarchyEntry(context: ModelContext, node: HierarchyNode): HierarchyEntry {
  // Listings only hold Collections and Contents
  const baseLabel: "Collection" | "Content" = getBaseNodeLabel(context, node) === "Collection" ? "Collection" : "Content";

  return { node, meta: { baseLabel } };
}

/**
 * View-agnostic fetching engine for a hierarchy listing
 *
 * The composable owns no state of its own: it writes the entries it fetches into the `entries` ref
 * the caller provides, and its bookkeeping into the `state` object the caller provides. A column
 * passes the store-owned `levels[i].entries` and `levels[i].state` (shared, reachable by the focus
 * pane); a future tree node passes local refs.
 *
 * Note: This will likely be replaced in the near future since it is not completely usable for tree/directory view.
 *
 * @param {MaybeRefOrGetter<HierarchyScope>} scope - Which set of nodes to list (database root, specific tags, etc.)
 * @param {Ref<HierarchyEntry[]>} entries - The sink the fetched entries are written into.
 * @param {Readonly<Ref<LevelState>>} state - The state of the level the composable works on. The passed in value is a computed ref,
 * but since no complete reassignment happens here (operations happen on its properties), it can be treated as a normal ref.
 * @param {UseHierarchyChildrenOptions} options - Reactive filters and sort.
 */
export function useHierarchyChildren(
  scope: MaybeRefOrGetter<HierarchyScope>,
  entries: Ref<HierarchyEntry[]>,
  state: Readonly<Ref<LevelState>>,
  options: UseHierarchyChildrenOptions,
) {
  const { api, addToastMessage } = useAppStore();
  const { getModelContext } = useConfigStore();

  const hasMore = computed<boolean>(() => state.value.initialized && state.value.cursor !== null);

  let controller: AbortController | null = null;

  onScopeDispose(() => controller?.abort());

  /**
   * Maps a node from the API into a column entry, deriving the cached base label.
   *
   * @param {HierarchyNode} node - A single node from the API.
   * @returns {HierarchyEntry} The column entry.
   */
  function createEntryFromNode(node: HierarchyNode): HierarchyEntry {
    return toHierarchyEntry(getModelContext(), node);
  }

  /**
   * Fetches one page and either replaces the sink or appends to it (de-duplicating by UUID, since a
   * freshly created node may sit on top of the list and be re-fetched by the cursor). A newer request aborts a running one.
   *
   * @param {object} fetchOptions - Options controlling how the fetched page is applied.
   * @param {boolean} fetchOptions.replace - Whether to replace the current entries (`true`)
   * or append new unique entries (`false`).
   * @returns {Promise<void>} Resolves when the page is applied or discarded.
   */
  async function fetchPage(fetchOptions: { replace: boolean }): Promise<void> {
    const { replace } = fetchOptions;

    controller?.abort();
    controller = new AbortController();

    const { signal } = controller;
    const target: LevelState = state.value;

    target.isLoading = true;

    let result: PaginationResult<HierarchyNode[]>;

    try {
      result = await api.listHierarchyNodes(
        toValue(scope),
        {
          filters: toValue(options.filters),
          sort: toValue(options.sort),
          cursor: target.cursor,
        },
        signal,
      );
    } catch (error: unknown) {
      if (signal.aborted) {
        return;
      }

      target.isLoading = false;

      throw error;
    }

    if (signal.aborted) {
      return;
    }

    target.isLoading = false;

    const fetched: HierarchyEntry[] = result.data.map((n: HierarchyNode) => createEntryFromNode(n));

    if (replace) {
      entries.value = fetched;
    } else {
      const existingUuids = new Set<string>(entries.value.map((e) => e.node.properties.uuid));

      entries.value.push(...fetched.filter((e) => !existingUuids.has(e.node.properties.uuid)));
    }

    target.pagination = result.pagination;
    target.cursor = result.pagination.nextCursor ?? null;
    target.initialized = true;
  }

  /**
   * Fetches the first page from scratch (drops the cursor). Call whenever filters, sort, search or
   * the parent change. A failure is shown in a toast.
   *
   * @returns {Promise<void>} Resolves when the first page is loaded or the failure is shown.
   */
  async function fetchFirstPage(): Promise<void> {
    state.value.cursor = null;

    try {
      await fetchPage({ replace: true });
    } catch (error: unknown) {
      showLoadError(error);
    }
  }

  /**
   * Fetches the next page (infinite scroll). No-op while loading or when there is nothing more.
   * A stale-cursor rejection (400) is recovered from by refetching the first page, any other failure is shown in a toast.
   *
   * @returns {Promise<void>} Resolves when the next page is loaded or the failure is shown.
   */
  async function fetchNextPage(): Promise<void> {
    if (state.value.isLoading || !hasMore.value) {
      return;
    }

    try {
      await fetchPage({ replace: false });
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 400) {
        await fetchFirstPage();

        return;
      }

      showLoadError(error);
    }
  }

  /**
   * Shows a failed listing request in a toast.
   *
   * @param {unknown} error - The caught error.
   * @returns {void} This function does not return any value.
   */
  function showLoadError(error: unknown): void {
    console.error("Error loading the list:", error);
    addToastMessage({
      severity: "error",
      summary: "List not loaded",
      detail: getErrorMessage(error, "The list could not be loaded."),
      life: 8000,
    });
  }

  return {
    hasMore,
    fetchFirstPage,
    fetchNextPage,
    createEntryFromNode,
  };
}
