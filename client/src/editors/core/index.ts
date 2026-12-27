/**
 * The contract every content editor (text, later image) implements. The host creates an editor with its factory and
 * then talks to it only through this interface and the editor's own extensions of it. Types only, framework-free.
 *
 * Like Tiptap, an editor groups its API: lifecycle and events on the instance, changes in `commands`, reads in `state`.
 */

/**
 * What changed since the last loaded or saved state, ready to be saved.
 *
 * @template Annotation - The host's annotation type.
 */
export interface ContentChanges<Annotation = unknown> {
  /** The content's body as it is stored, e.g. the plain text */
  body: string;
  /** The annotations to write, each with its status, deleted ones included */
  annotations: Annotation[];
}

/** A problem found while the editor loaded its content */
export interface ContentIssue {
  severity: "info" | "warning" | "error";
  code: string;
  message: string;
}

/** What the editor's commands change */
export interface ContentEditorCommands<Annotation = unknown> {
  /**
   * Makes the saved changes the last saved state: takes over the saved annotations and resets the undo history.
   *
   * @param {ContentChanges<Annotation>} changes - The changes as returned by `state.getChanges` and saved.
   * @param {ContentSaveResult} result - What the save returned.
   */
  applySaved(changes: ContentChanges<Annotation>, result: ContentSaveResult): boolean;
  /** Moves the caret behind the annotation, scrolls it into view and ends its highlight. */
  focusAnnotation(uuid: string): boolean;
  /** Moves the selection to the element with the uuid and scrolls it into view. */
  focusNode(uuid: string): boolean;
  /** Highlights the annotation, e.g. while its card is hovered, or ends the highlight. */
  highlightAnnotation(uuid: string, on: boolean): boolean;
  removeAnnotation(annotation: Annotation): boolean;
  /** Replaces the annotation's data, found by its uuid. */
  updateAnnotation(annotation: Annotation): boolean;
  /** Back to the last loaded or saved state, the undo history included. */
  reset(): boolean;
  /** Shows only the annotations of the given shapes. */
  setFilter(shapeRefs: string[]): boolean;
}

/**
 * Notifications of an editor. Handlers read what changed from {@linkcode ContentEditor.state}. `resize`: the editor's
 * element changed its size, e.g. so overlays can be laid out again.
 */
export type ContentEditorEvent = "create" | "update" | "selectionUpdate" | "transaction" | "resize" | "destroy";

export type ContentEditorEventHandler = () => void;

/** What an editor is created from */
export interface ContentEditorOptions<Content, Context, Settings, Request> {
  /** The content in the editor's input format, e.g. standoff for text */
  content: Content;
  /** The model and its config, which the editor reads its annotation types and their settings from */
  context: Context;
  /** The settings of this editor instance */
  settings: Settings;
  /** Called when the editor needs the host, e.g. to open a form */
  onRequest?: (request: Request) => void;
}

/** What a save returned, as far as the editor needs it */
export interface ContentSaveResult {
  /** uuids of the annotations the save deleted because they had no carrier left */
  deletedOrphans: string[];
}

/** What the editor's state tells, read-only */
export interface ContentEditorState<Annotation = unknown> {
  /** The problems found while loading the content */
  readonly parseIssues: readonly ContentIssue[];
  /** Why the content can't be saved at all, e.g. because of parse issues; `undefined` if it can */
  readonly saveBlockedReason: string | undefined;
  /**
   * The changes since the last loaded or saved state. Clones, so a failed save leaves the editor untouched.
   *
   * @throws {Error} If the content can't be converted into its stored format.
   */
  getChanges(): ContentChanges<Annotation>;
  /** Why the content can't be saved as it is now, e.g. missing values; empty if it can */
  getSaveProblems(): SaveProblem[];
  /** Whether the content or its annotations differ from the last loaded or saved state */
  isDirty(): boolean;
}

/** An editor instance */
export interface ContentEditor<Annotation = unknown> {
  readonly commands: ContentEditorCommands<Annotation>;
  readonly state: ContentEditorState<Annotation>;
  /** The editor's own element, e.g. as the positioning context for overlays */
  readonly element: HTMLElement;
  readonly isDestroyed: boolean;
  readonly isEditable: boolean;
  /** Destroys the editor and removes its element from the document. */
  destroy(): void;
  /**
   * Appends the editor's element to the host element.
   *
   * @param {HTMLElement} host - The element that hosts the editor from now on.
   */
  mount(host: HTMLElement): void;
  /**
   * Subscribes to an event.
   *
   * @returns {() => void} Unsubscribes the handler.
   */
  on(event: ContentEditorEvent, handler: ContentEditorEventHandler): () => void;
  off(event: ContentEditorEvent, handler: ContentEditorEventHandler): void;
  setEditable(editable: boolean): void;
}

/** Why the content can't be saved as it is now, to be fixed by the user */
export interface SaveProblem {
  code: string;
  /** Short title, e.g. for a toast */
  summary: string;
  message: string;
  /** Technical details for the console */
  details: string[];
  /** uuid of the first affected element, for `commands.focusNode` */
  target?: string;
}

/** Creates an editor of one medium */
export type ContentEditorFactory<Content, Context, Settings, Request, Editor extends ContentEditor> = (
  options: ContentEditorOptions<Content, Context, Settings, Request>,
) => Editor;
