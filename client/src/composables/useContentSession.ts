import {
  type ComputedRef,
  type InjectionKey,
  type Ref,
  type ShallowRef,
  computed,
  inject,
  provide,
  readonly,
  ref,
  shallowRef,
} from "vue";
import { onBeforeRouteLeave, onBeforeRouteUpdate } from "vue-router";
import { useEventListener } from "@vueuse/core";
import type { ContentEditor, SaveProblem } from "../editors/core";
import type { Annotation, ContentNode, Fingerprint, ModelAttribute } from "../models/types";
import AppError from "../errors/app.error";
import { findInvalidAttributes, saveContent, takeModifiedAt } from "../services/contentSave";
import { useAppStore } from "../store/app";
import { useConfigStore } from "../store/config";
import { getErrorMessage } from "../utils/helper/error";
import { cloneDeep } from "../utils/helper/helper";
import { getMediumAttributeName, isVisible } from "../utils/helper/modelHelper";
import { toAnnotations } from "../utils/helper/readPayload";

/**
 * The Content open in the editor page and everything around its editor that doesn't depend on the medium: loading,
 * the metadata, saving, cancelling and the warning before leaving with unsaved changes. Created by the page with
 * {@linkcode useContentSession}; the layout and the medium's component get it with {@linkcode injectContentSession}.
 */
export interface ContentSession {
  /** The Content with its current, possibly unsaved properties; `null` until loaded */
  content: Ref<ContentNode | null>;
  /** The Content as last loaded or saved, replaced (never changed) by loads and saves */
  savedContent: Ref<ContentNode | null>;
  /** The Content's annotations as loaded, for the medium's editor */
  annotations: Readonly<ShallowRef<Annotation[]>>;
  /** The editor of the Content's body, set by the medium's component; `null` while there is none, then only the properties are saved */
  editor: ShallowRef<ContentEditor<Annotation> | null>;
  /** The Content's visible properties without its body, edited in the metadata section */
  fields: ComputedRef<ModelAttribute[]>;
  isLoading: Readonly<Ref<boolean>>;
  isSaving: Readonly<Ref<boolean>>;
  /** Why the Content can't be shown; also set by the medium's component if its editor can't be built */
  loadError: Ref<Error | null>;
  /** Why the Content can't be saved, `undefined` if it can */
  saveBlockedReason: ComputedRef<string | undefined>;
  /** Back to the last loaded or saved state, the editor's included. */
  cancel(): void;
  /**
   * Loads the Content and its annotations, replacing the current ones. A newer load aborts this one; a failed one sets
   * `loadError`.
   */
  load(uuid: string): Promise<void>;
  /** Checks and saves the properties and the editor's changes, and reports the result in a toast. */
  save(): Promise<void>;
}

const CONTENT_SESSION_KEY: InjectionKey<ContentSession> = Symbol("contentSession");

/**
 * Returns the Content session of the nearest component that created one with {@linkcode useContentSession}.
 *
 * @returns {ContentSession} The session.
 * @throws {Error} If no ancestor created a session.
 */
export function injectContentSession(): ContentSession {
  const session: ContentSession | undefined = inject(CONTENT_SESSION_KEY);

  if (!session) {
    throw new Error("No Content session found: an ancestor component has to call useContentSession().");
  }

  return session;
}

/**
 * Creates a Content session and provides it to the component's subtree. Guards against leaving the route or the page
 * with unsaved changes.
 *
 * @returns {ContentSession} The session, also for the component itself, since it can't inject its own session.
 */
export function useContentSession(): ContentSession {
  const { api, addToastMessage } = useAppStore();
  const { getContentAttributes, getModelContext } = useConfigStore();

  const content = ref<ContentNode | null>(null);
  const savedContent = ref<ContentNode | null>(null);
  const annotations = shallowRef<Annotation[]>([]);
  const editor = shallowRef<ContentEditor<Annotation> | null>(null);
  const isLoading = ref<boolean>(true);
  const isSaving = ref<boolean>(false);
  const loadError = ref<Error | null>(null);

  /** Fingerprints of the Content and its annotations as last loaded or saved, by uuid. The editor's copies can be stale. */
  const fingerprints = new Map<string, Fingerprint>();

  /** Aborts the load of the previous Content when another one is opened */
  let loadController: AbortController | null = null;

  const fields = computed<ModelAttribute[]>(() => {
    if (!content.value) {
      return [];
    }

    const bodyAttribute: string | undefined = getMediumAttributeName(getModelContext(), content.value);

    return getContentAttributes(content.value).filter(
      (field) => field.attribute.name !== bodyAttribute && isVisible(getModelContext(), field),
    );
  });

  const saveBlockedReason = computed<string | undefined>(() => editor.value?.state.saveBlockedReason);

  onBeforeRouteUpdate(() => canLeaveRoute());
  onBeforeRouteLeave(() => canLeaveRoute());
  useEventListener("beforeunload", (event: BeforeUnloadEvent) => {
    if (!loadError.value && hasUnsavedChanges()) {
      event.preventDefault();
    }
  });

  /**
   * Whether the route may be left: not during a save, and with unsaved changes only if the user confirms.
   *
   * @returns {boolean} Whether to leave.
   */
  function canLeaveRoute(): boolean {
    if (isSaving.value) {
      return false;
    }

    if (loadError.value || !hasUnsavedChanges()) {
      return true;
    }

    // TODO: Use PrimeVue confirmation dialog instead of browser default?
    return window.confirm("Do you really want to leave? you have unsaved changes");
  }

  function cancel(): void {
    if (isSaving.value) {
      return;
    }

    content.value = cloneDeep(savedContent.value);
    editor.value?.commands.reset();
  }

  /**
   * Checks the Content's visible properties against the model and warns about the invalid ones.
   *
   * @param {ContentNode} current - The Content with its current properties.
   * @returns {boolean} Whether all properties are valid.
   */
  function checkProperties(current: ContentNode): boolean {
    const invalidFields: ModelAttribute[] = findInvalidAttributes(getModelContext(), fields.value, current);

    if (invalidFields.length > 0) {
      addToastMessage({
        severity: "warn",
        summary: "Invalid metadata",
        detail: "Please correct these values first: " + invalidFields.map((field) => field.attribute.name).join(", "),
        life: 3000,
      });
    }

    return invalidFields.length === 0;
  }

  /**
   * Whether the editor's content or the Content's properties differ from the saved state.
   *
   * @returns {boolean} Whether there are unsaved changes.
   */
  function hasUnsavedChanges(): boolean {
    return (editor.value?.state.isDirty() ?? false) || hasUnsavedPropertyChanges();
  }

  /**
   * Whether a property of the Content differs from its saved value. A missing property equals `null`.
   *
   * @returns {boolean} Whether a property changed.
   */
  function hasUnsavedPropertyChanges(): boolean {
    const current: Record<string, unknown> = content.value?.properties ?? {};
    const saved: Record<string, unknown> = savedContent.value?.properties ?? {};
    const names = new Set<string>([...Object.keys(current), ...Object.keys(saved)]);

    return [...names].some((name) => JSON.stringify(current[name] ?? null) !== JSON.stringify(saved[name] ?? null));
  }

  async function load(uuid: string): Promise<void> {
    loadController?.abort();
    loadController = new AbortController();

    const { signal } = loadController;

    isLoading.value = true;
    loadError.value = null;

    try {
      const { node, graph } = await api.getNodeWithGraph(uuid, {}, signal);

      if (signal.aborted) {
        return;
      }

      const loadedContent = node as ContentNode;
      const loadedAnnotations: Annotation[] = toAnnotations(graph, uuid);

      content.value = loadedContent;
      savedContent.value = cloneDeep(loadedContent);
      annotations.value = loadedAnnotations;
      fingerprints.clear();
      [loadedContent, ...loadedAnnotations.flatMap((annotation) => [annotation.node, ...annotation.nodes])].forEach((node) => {
        if (node.fingerprint) {
          fingerprints.set(node.properties.uuid, node.fingerprint);
        }
      });
    } catch (error: unknown) {
      if (signal.aborted) {
        return;
      }

      console.error("Error loading the Content:", error);
      loadError.value = error instanceof Error ? error : new AppError("The text could not be loaded.", { cause: error });
    } finally {
      if (!signal.aborted) {
        isLoading.value = false;
      }
    }
  }

  async function save(): Promise<void> {
    const current: ContentEditor<Annotation> | null = editor.value;

    if (isSaving.value || saveBlockedReason.value || !content.value) {
      return;
    }

    const [problem]: SaveProblem[] = current?.state.getSaveProblems() ?? [];

    if (current && problem) {
      showSaveProblem(current, problem);
      return;
    }

    if (!checkProperties(content.value)) {
      return;
    }

    isSaving.value = true;
    current?.setEditable(false);

    try {
      const context = getModelContext();
      const saved = await saveContent(current, content.value, { api, context, fingerprints });
      const bodyAttribute: string | undefined = getMediumAttributeName(context, saved.content);

      savedContent.value = cloneDeep(saved.content);

      // Only the body, so metadata edited during the save stays an unsaved change
      if (content.value && bodyAttribute) {
        const properties = content.value.properties as unknown as Record<string, unknown>;

        properties[bodyAttribute] = (saved.content.properties as unknown as Record<string, unknown>)[bodyAttribute];
        takeModifiedAt(context, content.value, saved.stampedAt);
      }

      showSaveResult("success");
    } catch (error: unknown) {
      showSaveResult("error", getErrorMessage(error, "The changes could not be saved."));
      console.error("Error saving the Content:", error);
    } finally {
      current?.setEditable(true);
      isSaving.value = false;
    }
  }

  /**
   * Names a problem that prevents saving in a toast and moves the selection to the first affected element.
   *
   * @param {ContentEditor<Annotation>} current - The editor of the Content.
   * @param {SaveProblem} problem - The problem.
   * @returns {void} This function does not return any value.
   */
  function showSaveProblem(current: ContentEditor<Annotation>, problem: SaveProblem): void {
    console.warn(`${problem.summary}:`, problem.details);

    addToastMessage({ severity: "warn", summary: problem.summary, detail: problem.message, life: 5000 });

    if (problem.target) {
      current.commands.focusNode(problem.target);
    }
  }

  /**
   * Reports the result of a save in a toast; errors stay longer, so their detail can be read.
   *
   * @param {"success" | "error"} result - Whether the save succeeded.
   * @param {string} [detail] - What went wrong, for errors.
   * @returns {void} This function does not return any value.
   */
  function showSaveResult(result: "success" | "error", detail: string = ""): void {
    addToastMessage({
      severity: result,
      summary: result === "success" ? "Changes saved successfully" : "Error saving changes",
      detail,
      life: result === "success" ? 2000 : 8000,
    });
  }

  const session: ContentSession = {
    content,
    savedContent,
    annotations,
    editor,
    fields,
    isLoading: readonly(isLoading),
    isSaving: readonly(isSaving),
    loadError,
    saveBlockedReason,
    cancel,
    load,
    save,
  };

  provide(CONTENT_SESSION_KEY, session);

  return session;
}
