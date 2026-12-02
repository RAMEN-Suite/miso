import { DeepReadonly, readonly, Ref, ref } from "vue";
import { NodeSearchState } from "../models/types";
import { useTimeoutFn } from "@vueuse/core";
import { FETCH_DELAY } from "../config/constants";

export interface UseNodeSearchStateReturn {
  searchState: DeepReadonly<Ref<NodeSearchState>>;
  resetSearchState: () => void;
  updateSearchState: (state: Partial<NodeSearchState>, options?: { immediate: boolean }) => void;
}

/** Page size of a search without a `limit` option */
const DEFAULT_LIMIT: number = 10;

/**
 * Composable function for managing the state of a node search, combined with pagination. The fields are named like the
 * request fields of the search (see `SearchQuery`).
 *
 * The returned object contains the following properties:
 * - `searchState`: A reactive object with the search state. The object is readonly, but its properties are not.
 * - `resetSearchState`: A function that resets the search state to its default values.
 * - `updateSearchState`: A function that updates the search state with given data. These are partials, so not all
 *   fields will be updated.
 *
 * @param {Object} options - The options for the search.
 * @param {number} [options.limit] - The number of results to fetch per page, 10 if not given.
 * @returns {UseNodeSearchStateReturn} An object with reactive properties for performing a search query on the backend.
 */
export function useNodeSearchState(options: { limit?: number }): UseNodeSearchStateReturn {
  const limit: number = options.limit ?? DEFAULT_LIMIT;

  const searchState = ref<NodeSearchState>(defaultState());

  /**
   * The search state without any search input, on the first page and sorted ascending.
   *
   * @returns {NodeSearchState} The default search state.
   */
  function defaultState(): NodeSearchState {
    return { search: "", order: "asc", limit, offset: 0 };
  }

  /**
   * Resets the search state to its default values. Currently only used when the uuid of a route changes
   * and new data need to be fetched without any filters applied.
   *
   * @returns {void} This function does not return any value.
   */
  function resetSearchState(): void {
    searchState.value = defaultState();
  }

  /** Debounced update of the search state */
  const { start: updateDebounced } = useTimeoutFn(
    (state: Partial<NodeSearchState>) => {
      updateState(state);
    },
    FETCH_DELAY,
    { immediate: false },
  );

  /**
   * Updates the search state with given data. These are partials, so not all fields will be updated.
   * If the `immediate` option is set to true (default), the search state is updated immediately. If set to false,
   * the update is debounced with the time specified in `FETCH_DELAY` (currently 500ms).
   *
   * @param {Partial<NodeSearchState>} state - The fields to update.
   * @param {{ immediate: boolean }} options - Optional options object.
   * @param {boolean} options.immediate - Whether to update the search state immediately or not.
   */
  function updateSearchState(state: Partial<NodeSearchState>, options: { immediate: boolean } = { immediate: true }): void {
    const { immediate } = options;

    if (immediate) {
      updateState(state);
    } else {
      updateDebounced(state);
    }
  }

  /**
   * Updates the search state with given data immediately. These are partials, so not all fields will be updated.
   *
   * @param {Partial<NodeSearchState>} state - The fields to update.
   */
  function updateState(state: Partial<NodeSearchState>): void {
    searchState.value = { ...searchState.value, ...state };
  }

  return {
    searchState: readonly(searchState),
    resetSearchState,
    updateSearchState,
  };
}
