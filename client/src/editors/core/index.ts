/**
 * The contract every content editor (text, later image) implements. The host creates an editor with its factory and
 * then talks to it only through this interface and the editor's own extensions of it. Types only, framework-free.
 *
 * Like Tiptap, an editor groups its API: lifecycle and events on the instance, changes in `commands`, reads in `state`.
 */

/** A problem found while the editor loaded its content */
export interface ContentIssue {
  severity: "info" | "warning" | "error";
  code: string;
  message: string;
}

/** What the editor's commands change */
export interface ContentEditorCommands {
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
export interface ContentEditorOptions<Content, Settings, Request> {
  /** The content in the editor's input format, e.g. standoff for text */
  content: Content;
  /** The settings of this editor instance */
  settings: Settings;
  /** Called when the editor needs the host, e.g. to open a form */
  onRequest?: (request: Request) => void;
}

/** What the editor's state tells, read-only */
export interface ContentEditorState {
  /** The problems found while loading the content */
  readonly parseIssues: readonly ContentIssue[];
  /** Whether the content or its annotations differ from the last loaded or saved state */
  isDirty(): boolean;
}

/** An editor instance */
export interface ContentEditor {
  readonly commands: ContentEditorCommands;
  readonly state: ContentEditorState;
  readonly isDestroyed: boolean;
  readonly isEditable: boolean;
  destroy(): void;
  /**
   * Subscribes to an event.
   *
   * @returns {() => void} Unsubscribes the handler.
   */
  on(event: ContentEditorEvent, handler: ContentEditorEventHandler): () => void;
  off(event: ContentEditorEvent, handler: ContentEditorEventHandler): void;
  setEditable(editable: boolean): void;
}

/** Creates an editor of one medium */
export type ContentEditorFactory<Content, Settings, Request, Editor extends ContentEditor> = (
  options: ContentEditorOptions<Content, Settings, Request>,
) => Editor;
