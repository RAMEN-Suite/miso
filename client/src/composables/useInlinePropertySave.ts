import { ref, Ref } from "vue";
import { useEventListener } from "@vueuse/core";
import { CollectionNode, ContentNode, ModelAttribute } from "../models/types";
import NetworkError from "../errors/network.error";
import { useAppStore } from "../store/app";
import { useConfigStore } from "../store/config";
import { useHierarchyStore } from "../store/hierarchy";
import { getErrorMessage } from "../utils/helper/error";
import { cloneDeep, isSameValue } from "../utils/helper/helper";
import {
  getClassifierRef,
  getNodeAttributes,
  getOptions,
  getValueType,
  isEditable,
  isEmptyValue,
  isList,
  isRequired,
  isSystemAttribute,
  validateValue,
} from "../utils/helper/modelHelper";

/** `quiet`: an invalid value is neither saved nor marked, e.g. while the focus moves between the inputs of a list */
export interface CommitOptions {
  quiet?: boolean;
}

/** Save state of a single property, shown as an indicator at its field. */
export interface FieldSaveState {
  state: "saving" | "error";
  /** Why the field could not be saved (validation or request error). */
  message?: string;
}

/** A node whose properties are saved one by one */
type PatchableNode = CollectionNode | ContentNode;

/** A save that takes longer than this is aborted. */
export const SAVE_TIMEOUT_MS: number = 15_000;

/**
 * Returns a readable message for a failed save, with the timeout it waited for.
 *
 * @param {unknown} error - The caught error.
 * @returns {string} The message.
 */
export function describeSaveError(error: unknown): string {
  if (error instanceof NetworkError && error.code === "timeout") {
    return `No response after ${SAVE_TIMEOUT_MS / 1000} seconds. Reload to see whether it was saved.`;
  }

  return getErrorMessage(error, "Unknown error");
}

/**
 * Sets the missing properties of a node to `null`, so every field has an input value.
 *
 * @param {PatchableNode} node - The node to fill in.
 * @param {ModelAttribute[]} fields - The attributes of the node.
 * @returns {void} This function does not return any value.
 */
export function fillMissingProperties(node: PatchableNode, fields: ModelAttribute[]): void {
  fields.forEach((field) => {
    const name: string = field.attribute.name;

    if (!(name in node.properties)) {
      node.properties[name] = null;
    }
  });
}

/**
 * Returns the icon classes for a field's save state.
 *
 * @param {FieldSaveState | undefined} state - The save state.
 * @returns {string} The icon classes, empty if there is no state.
 */
export function getFieldStatusIcon(state: FieldSaveState | undefined): string {
  if (state?.state === "saving") {
    return "icon-loader-circle animate-spin";
  } else if (state?.state === "error") {
    return "icon-alert-circle";
  }

  return "";
}

/**
 * Saves the properties of a node one by one, as they are edited inline (focus panes). Each save counts as a pending
 * hierarchy update, is shown at its field and rolled back if the request fails.
 *
 * @param {() => T} draft - The node the inputs show and edit.
 * @param {() => T} saved - The saved state of the node. A new object means another node, whose saves no longer touch
 *   the field states.
 * @param {(updated: T) => void} [onSaved] - Called with the updated node after each successful save.
 * @returns The field save states and the handlers for the inputs.
 */
export function useInlinePropertySave<T extends PatchableNode>(draft: () => T, saved: () => T, onSaved?: (updated: T) => void) {
  const { api, addToastMessage } = useAppStore();
  const { getModelContext } = useConfigStore();
  const { pendingUpdates } = useHierarchyStore();

  /** Save state per property name of the shown node. Properties without a state are idle. */
  const fieldStates: Ref<Record<string, FieldSaveState>> = ref({});

  /** The last save per property name. A new save of the property waits for it, so they commit in order. */
  const lastSaves = new Map<string, Promise<unknown>>();

  useEventListener(window, "beforeunload", (event: BeforeUnloadEvent) => {
    if (hasUncommittedChanges()) {
      event.preventDefault();
    }
  });

  /**
   * Saves an editable property, validated against the model and the inputs in its row.
   *
   * @param {ModelAttribute} field - The attribute.
   * @param {HTMLElement | null} row - The table row of the property, for the native input constraints.
   * @param {CommitOptions} [options] - See {@linkcode CommitOptions}.
   * @returns {void} This function does not return any value.
   */
  function commitField(field: ModelAttribute, row: HTMLElement | null, options: CommitOptions = {}): void {
    if (!isEditable(getModelContext(), field)) {
      return;
    }

    void commitProperty(field.attribute.name, (value) => validateField(field, value, row), options);
  }

  /**
   * Saves a single property if it changed and is valid. Invalid values are marked at the field instead.
   * The value counts as saved right away and is rolled back if the request fails, but not after a timeout, since the
   * server may still save it. Saves of the same property run one after another.
   *
   * @param {string} name - The property name.
   * @param {(value: unknown) => string | null} validate - Returns a message if the value is invalid.
   * @param {CommitOptions} [options] - See {@linkcode CommitOptions}.
   * @returns {Promise<void>} Resolves when the save is done.
   */
  async function commitProperty(
    name: string,
    validate: (value: unknown) => string | null,
    options: CommitOptions = {},
  ): Promise<void> {
    const savedNode: T = saved();
    const value: unknown = cloneDeep(draft().properties[name]);
    const previous: unknown = savedNode.properties[name];

    if (isSameValue(value, previous)) {
      setFieldState(savedNode, name, null);

      return;
    }

    const invalidMessage: string | null = validate(value);

    if (invalidMessage && options.quiet) {
      return;
    }

    if (invalidMessage) {
      setFieldState(savedNode, name, { state: "error", message: invalidMessage });

      return;
    }

    savedNode.properties[name] = value;
    setFieldState(savedNode, name, { state: "saving" });
    pendingUpdates.value++;

    try {
      const request: Promise<T> = (lastSaves.get(name) ?? Promise.resolve()).then(() =>
        api.patchNode(savedNode, { [name]: value ?? null }, AbortSignal.timeout(SAVE_TIMEOUT_MS)),
      );

      lastSaves.set(
        name,
        request.catch(() => undefined),
      );

      const updated: T = await request;

      takeSystemValues(savedNode, updated);
      onSaved?.(updated);

      // A newer value of the same property might be on its way already. Compared by content: objects and lists are read
      // back as reactive proxies, which are never identical to the value
      if (isSameValue(savedNode.properties[name], value)) {
        setFieldState(savedNode, name, null);
      }
    } catch (error: unknown) {
      // The server may still commit a save the client stopped waiting for, so a timeout keeps the value
      const timedOut: boolean = error instanceof NetworkError && error.code === "timeout";
      const message: string = describeSaveError(error);

      if (!timedOut && isSameValue(savedNode.properties[name], value)) {
        savedNode.properties[name] = previous;
      }

      setFieldState(savedNode, name, { state: "error", message });
      addToastMessage({ severity: "error", summary: timedOut ? "Maybe not saved" : "Not saved", detail: message, life: 4000 });
    } finally {
      pendingUpdates.value--;
    }
  }

  /**
   * Writes an input value to the draft and saves it right away if the property saves on change.
   *
   * @param {ModelAttribute} field - The attribute.
   * @param {unknown} value - The new value.
   * @returns {void} This function does not return any value.
   */
  function handleFieldInput(field: ModelAttribute, value: unknown): void {
    draft().properties[field.attribute.name] = value;

    // Picked values have no native constraints to check, so no row is needed for validation
    if (savesOnChange(field)) {
      commitField(field, null);
    }
  }

  /**
   * Whether an input holds a value that isn't saved, e.g. one still being typed or an invalid one.
   *
   * Used to warn the user before leaving the route/page.
   *
   * @returns {boolean} Whether a property of the draft differs from the saved node.
   */
  function hasUncommittedChanges(): boolean {
    const savedProperties: Record<string, unknown> = saved().properties;

    return Object.entries(draft().properties).some(([name, value]) => !isSameValue(value, savedProperties[name]));
  }

  /**
   * Restores the saved value of a property and clears its error.
   *
   * @param {string} name - The property name.
   * @returns {void} This function does not return any value.
   */
  function revertProperty(name: string): void {
    const savedNode: T = saved();

    draft().properties[name] = cloneDeep(savedNode.properties[name] ?? null);
    setFieldState(savedNode, name, null);
  }

  /**
   * Whether a property saves on change instead of on leaving the field, since its value is picked, not typed. Lists
   * save on leaving, since adding an item is a change too.
   *
   * @param {ModelAttribute} field - The attribute.
   * @returns {boolean} Whether the property saves on change.
   */
  function savesOnChange(field: ModelAttribute): boolean {
    return (
      !isList(field) &&
      (getValueType(getModelContext(), field) === "Boolean" || getOptions(getModelContext(), field) !== undefined)
    );
  }

  /**
   * Sets or clears the save state of a property, unless another node is shown by now.
   *
   * @param {T} savedNode - The saved state of the node the property belongs to.
   * @param {string} name - The property name.
   * @param {FieldSaveState | null} state - The new state, `null` to clear it.
   * @returns {void} This function does not return any value.
   */
  function setFieldState(savedNode: T, name: string, state: FieldSaveState | null): void {
    if (saved() !== savedNode) {
      return;
    }

    if (state) {
      fieldStates.value[name] = state;
    } else {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- Safe to delete
      delete fieldStates.value[name];
    }
  }

  /**
   * Takes the system attributes the server stamped on a save (e.g. MODIFIED_AT) into the saved node, and into the shown
   * one if it is still the same node.
   *
   * @param {T} savedNode - The saved state of the node the save was for.
   * @param {T} updated - The node as the server returned it.
   * @returns {void} This function does not return any value.
   */
  function takeSystemValues(savedNode: T, updated: T): void {
    const context = getModelContext();
    const classifierRef: string | null = getClassifierRef(context, updated);
    const names: string[] = (classifierRef ? getNodeAttributes(context, classifierRef) : [])
      .filter((entry) => isSystemAttribute(context, entry))
      .map((entry) => entry.attribute.name);
    const nodes: T[] = draft().properties.uuid === savedNode.properties.uuid ? [savedNode, draft()] : [savedNode];
    const values = updated.properties as unknown as Record<string, unknown>;

    nodes.forEach((node) => {
      names.forEach((name) => {
        (node.properties as unknown as Record<string, unknown>)[name] = values[name] ?? null;
      });
    });
  }

  /**
   * Validates a value against the model (with RAMEN core) and the native constraints of its inputs.
   *
   * @param {ModelAttribute} field - The attribute.
   * @param {unknown} value - The value to check.
   * @param {HTMLElement | null} row - The table row with the inputs of the property.
   * @returns {string | null} The validation message, or `null` if the value is valid.
   */
  function validateField(field: ModelAttribute, value: unknown, row: HTMLElement | null): string | null {
    const [modelError] = validateValue(getModelContext(), field, value);

    if (modelError) {
      return isRequired(field) && isEmptyValue(value) ? "A value is required." : modelError;
    }

    const invalidInput: HTMLInputElement | null | undefined = row?.querySelector<HTMLInputElement>("input:invalid");

    return invalidInput ? invalidInput.validationMessage : null;
  }

  return { fieldStates, commitField, commitProperty, handleFieldInput, revertProperty };
}
