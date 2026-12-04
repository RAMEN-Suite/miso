import { readonly, ref } from "vue";
import { useAppStore } from "./app";
import { ContentNode } from "../models/types";
import { cloneDeep } from "../utils/helper/helper";
import AppError from "../errors/app.error";

const { api } = useAppStore();

// Data
const text = ref<ContentNode | null>(null);
const initialText = ref<ContentNode | null>(null);

// Fetch status
const isFetching = ref<boolean>(false);
const error = ref<Error | null>(null);

export function useTextStore() {
  /**
   * Fetches the Content and makes it the current and the saved text.
   *
   * @param {string} uuid - The uuid of the Content.
   * @param {object} [options] - Optional settings.
   * @param {AbortSignal} [options.signal] - Aborts the request when another text is opened. An aborted request changes nothing.
   * @returns {Promise<void>} Resolves when the text is set (or the request failed or was aborted).
   */
  async function fetchAndInitializeText(uuid: string, options: { signal?: AbortSignal } = {}): Promise<void> {
    const { signal } = options;

    isFetching.value = true;

    error.value = null;

    try {
      const content: ContentNode = await api.getContent(uuid, signal);

      if (signal?.aborted) {
        return;
      }

      initializeText(content);
    } catch (e: unknown) {
      if (signal?.aborted) {
        return;
      }

      error.value = e instanceof Error ? e : new AppError("The text could not be loaded.", { cause: e });
      console.error("Error fetching text:", e);
    } finally {
      isFetching.value = false;
    }
  }

  function initializeText(newText: ContentNode): void {
    text.value = newText;
    initialText.value = cloneDeep(newText);
  }

  return {
    error: readonly(error),
    initialText,
    isFetching: readonly(isFetching),
    text,
    fetchAndInitializeText,
  };
}
