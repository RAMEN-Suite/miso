import { ref, Ref } from "vue";
import { EditGraph, EntityNode } from "../models/types";
import { useAppStore } from "../store/app";
import { useConfigStore } from "../store/config";
import { toGraphNode } from "../utils/helper/editGraph";
import { getErrorMessage } from "../utils/helper/error";

/**
 * Deletes Entities with the generic write. The server detaches their relations; a write that leaves an annotation
 * without a required reference is rejected, so nothing is deleted then.
 *
 * @returns The running flag (guards against double clicks) and the delete function.
 */
export function useDeleteEntity(): { isDeleting: Ref<boolean>; deleteEntity: (entity: EntityNode) => Promise<boolean> } {
  const { api, addToastMessage } = useAppStore();
  const { getModelContext } = useConfigStore();

  const isDeleting = ref<boolean>(false);

  /**
   * Deletes an Entity and shows the result in a toast. Ignored while another deletion is running.
   *
   * @param {EntityNode} entity - The Entity, read with its fingerprint.
   * @returns {Promise<boolean>} Whether it was deleted.
   */
  async function deleteEntity(entity: EntityNode): Promise<boolean> {
    if (isDeleting.value) {
      return false;
    }

    const graph: EditGraph = {
      nodes: [{ ...toGraphNode(getModelContext(), entity), status: "deleted" }],
      relations: [],
    };

    isDeleting.value = true;

    try {
      await api.saveGraph(graph);

      addToastMessage({ severity: "success", summary: "Deleted", detail: `“${entity.properties.label}”`, life: 2000 });

      return true;
    } catch (error: unknown) {
      console.error(`Error deleting entity ${entity.properties.uuid}:`, error);
      addToastMessage({
        severity: "error",
        summary: "Not deleted",
        detail: getErrorMessage(
          error,
          "Nothing was deleted.",
          `“${entity.properties.label}” can't be deleted, because other data depends on it.`,
        ),
        life: 8000,
      });

      return false;
    } finally {
      isDeleting.value = false;
    }
  }

  return { isDeleting, deleteEntity };
}
