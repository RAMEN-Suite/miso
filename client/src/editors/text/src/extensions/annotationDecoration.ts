import { Plugin, PluginKey, Transaction, EditorState } from "@tiptap/pm/state";
import { Mapping } from "@tiptap/pm/transform";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import { Extension } from "@tiptap/core";
import { Node } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { AddAnnotationStep } from "../steps/addAnnotationStep";
import { Annotation, TextAnnotationAppearance, cloneDeep, useConfigStore } from "../external";
import { getHighlightStyle, toInlineStyle } from "../rendering/highlight";
import { RemoveAnnotationStep } from "../steps/removeAnnotationStep";
import { UpdateAnnotationStep } from "../steps/updateAnnotationStep";
import { indexToPosition, trimRangeToText } from "../utils/helper/positionHelper";
import { Range } from "../models/types";

const { isZeroPoint } = useConfigStore();

/**
 * Whether range annotations may overflow their text, i.e. grow over a line break, zero-point or new paragraph
 * inserted at their start or end (and the text typed after it).
 */
const ALLOW_ANNOTATION_OVERFLOW = false as const;

/** Style of zero-point annotations outside the filter. Dimmed, not hidden, so they can't be deleted unnoticed. */
const DIMMED_ZERO_POINT_STYLE: Partial<CSSStyleDeclaration> = { opacity: "0.25" };

export const ANNOTATION_DECORATION_KEY = new PluginKey<AnnotationDecorationState>("annotationDecoration");

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    annotationDecoration: {
      /**
       * Adds a range annotation between the given positions. The annotation is cloned and stored in the decoration.
       *
       * @param {Annotation} annotation - The annotation to add.
       * @param {number} from - The document position where the annotation starts.
       * @param {number} to - The document position where the annotation ends.
       */
      addAnnotationDecoration: (annotation: Annotation, from: number, to: number) => ReturnType;
      /**
       * Replaces the data of an existing range annotation, matched by its uuid. Its range is not changed.
       *
       * @param {Annotation} annotation - The updated annotation.
       */
      updateAnnotationDecoration: (annotation: Annotation) => ReturnType;
      /**
       * Removes a range annotation, matched by its uuid.
       *
       * @param {Annotation} annotation - The annotation to remove.
       */
      removeAnnotationDecoration: (annotation: Annotation) => ReturnType;
      /**
       * Creates the decorations of all given range annotations (zero-point annotations are skipped) and replaces
       * the existing ones. The given annotation objects are stored as they are and must not be mutated afterwards.
       */
      initializeDecorations: (
        annotations: Map<string, Annotation>,
        selectedShapeRefs: string[],
        visibleFrom: number,
        visibleTo: number,
      ) => ReturnType;
      /**
       * Replaces the stored annotations with their saved state after a successful save. Ranges are not changed.
       *
       * Not added to the undo history, since it does not reflect a user action.
       *
       * @param {Map<string, Annotation>} annotations - The saved annotations, keyed by uuid. Annotations without
       *   a decoration (e.g. zero-point annotations) are ignored.
       */
      applySavedAnnotations: (annotations: Map<string, Annotation>) => ReturnType;
      /**
       * Shows only the annotations of the given shapes. Zero-point annotations of other shapes are dimmed.
       *
       * @param {string[]} selectedShapeRefs - The refs of the shapes to show.
       */
      applyFilterUpdates: (selectedShapeRefs: string[]) => ReturnType;
      applyViewportUpdates: (docRange: { from: number; to: number }) => ReturnType;
    };
  }
}

interface AnnotationDecorationState {
  all: DecorationSet;
  filtered: DecorationSet;
  visibleFrom: number;
  visibleTo: number;
  selectedShapeRefs: string[];
  /** Counter that increases whenever an annotation is added, removed or its data replaced. Not affected by text edits. */
  revision: number;
}

type TransactionMeta = InitMeta | FilterUpdateMeta | ViewportMeta | SavedMeta | undefined;

interface InitMeta {
  type: "initialize";
  annotations: Map<string, Annotation>;
  visibleFrom: number;
  visibleTo: number;
  selectedShapeRefs: string[];
}

interface SavedMeta {
  type: "annotationsSaved";
  annotations: Map<string, Annotation>;
}

interface FilterUpdateMeta {
  type: "filterUpdated";
  selectedShapeRefs: string[];
}

interface ViewportMeta {
  type: "viewportChanged";
  visibleFrom: number;
  visibleTo: number;
}

export interface AnnotationDecorationSpec {
  /** Ref of the annotation's shape, empty for annotations without one */
  _shapeRef: string;
  _uuid: string;
  /**
   * The annotation itself (data, status, nodes and relations). The decoration is its source of truth while it
   * is in the editor. Must be treated as immutable; changes replace the whole decoration.
   */
  _annotation: Annotation;
}

interface AnnotationDecorationOptions {
  /**
   * Returns the configured appearance of the given annotation shape, used for the inline style of its decorations.
   *
   * @param {string} shapeRef The ref of the annotation shape
   * @returns {TextAnnotationAppearance | undefined} The configured appearance or undefined if not found
   */
  getAppearance: (shapeRef: string) => TextAnnotationAppearance | undefined;
}

function findDecorationsByUuid(decorationSet: DecorationSet, uuid: string): Decoration[] {
  return decorationSet.find(undefined, undefined, (spec: AnnotationDecorationSpec) => spec._uuid === uuid);
}

/**
 * Creates the decorations to render: the range decorations of the selected shapes in the viewport, and decorations
 * that dim the zero-points of the other shapes in the whole document.
 *
 * @param {DecorationSet} decorationSet - All range decorations.
 * @param filters - The selected shapes and the viewport.
 * @param {Transaction} tr - The transaction whose document the decorations belong to.
 * @returns {DecorationSet} The decorations to render.
 */
function createFilteredDecorations(
  decorationSet: DecorationSet,
  filters: {
    selectedShapeRefs: string[];
    visibleFrom: number;
    visibleTo: number;
  },
  tr: Transaction,
): DecorationSet {
  const { doc } = tr;
  const { selectedShapeRefs, visibleFrom, visibleTo } = filters;

  const filteredDecorations: Decoration[] = decorationSet.find(visibleFrom, visibleTo, (spec: AnnotationDecorationSpec) =>
    selectedShapeRefs.includes(spec._shapeRef),
  );

  doc.descendants((node: Node, pos: number) => {
    const shapeRef: string = (node.attrs._annotation as Annotation | null)?.node.shapeRef ?? "";

    if (node.type.name === "zeroPointAnnotation" && !selectedShapeRefs.includes(shapeRef)) {
      filteredDecorations.push(Decoration.node(pos, pos + node.nodeSize, { style: toInlineStyle(DIMMED_ZERO_POINT_STYLE) }));
    }
  });

  return DecorationSet.create(doc, filteredDecorations);
}

/**
 * Whether a change clips the decoration, i.e. deletes the text at its start or end (or all of it). Pure shifts by
 * changes before the decoration don't count.
 *
 * @param {Decoration} deco - The decoration, in the coordinates before the change.
 * @param {Mapping} mapping - The mapping of the change.
 * @returns {boolean} Whether a boundary of the decoration lies in a deleted range.
 */
export function isClippedBy(deco: Decoration, mapping: Mapping): boolean {
  return mapping.mapResult(deco.from, 1).deleted || mapping.mapResult(deco.to, -1).deleted;
}

export const AnnotationDecoration = Extension.create<AnnotationDecorationOptions>({
  name: "annotationDecoration",

  addOptions() {
    return {
      getAppearance: () => undefined,
    };
  },

  /**
   * Starts a new undo group with every transaction that clips an annotation. Undo restores the clipped range from the
   * positions before the transaction, which are only right if no earlier edit is grouped with it.
   */
  dispatchTransaction({ transaction, next }) {
    if (transaction.docChanged) {
      const decorationSet: DecorationSet | undefined = ANNOTATION_DECORATION_KEY.getState(this.editor.state)?.all;

      if (decorationSet?.find().some((deco: Decoration) => isClippedBy(deco, transaction.mapping))) {
        closeHistory(transaction);
      }
    }

    next(transaction);
  },

  addCommands() {
    return {
      addAnnotationDecoration:
        (annotation: Annotation, from: number, to: number) =>
        ({ tr, dispatch }) => {
          // Add placeholder step that signals plugin what to execute. Cloned since the annotation is stored
          // in the decoration and must not share references with the caller (e.g. reactive form data).
          tr.step(new AddAnnotationStep(cloneDeep(annotation), from, to));

          dispatch?.(tr);

          return true;
        },

      updateAnnotationDecoration:
        (annotation: Annotation) =>
        ({ tr, dispatch, state }) => {
          const pluginState: AnnotationDecorationState | undefined = ANNOTATION_DECORATION_KEY.getState(state);

          if (!pluginState) {
            return false;
          }

          const decos: Decoration[] = findDecorationsByUuid(pluginState.all, annotation.node.properties.uuid);

          if (!decos.length) {
            return false;
          }

          const { _annotation: oldAnnotation } = decos[0].spec as AnnotationDecorationSpec;

          tr.step(new UpdateAnnotationStep(oldAnnotation, cloneDeep(annotation)));

          dispatch?.(tr);

          return true;
        },

      removeAnnotationDecoration:
        (annotation: Annotation) =>
        ({ tr, dispatch, state }) => {
          const pluginState: AnnotationDecorationState | undefined = ANNOTATION_DECORATION_KEY.getState(state);

          if (!pluginState) {
            return false;
          }

          // Annotation must be found to be included in the step, since undo and redo need to know
          // what annotation object to (re)create
          const decos: Decoration[] = findDecorationsByUuid(pluginState.all, annotation.node.properties.uuid);

          if (!decos.length) {
            return false;
          }

          const deco: Decoration = decos[0];
          const { _annotation: storedAnnotation } = deco.spec as AnnotationDecorationSpec;

          tr.step(new RemoveAnnotationStep(storedAnnotation, deco.from, deco.to));

          dispatch?.(tr);

          return true;
        },

      initializeDecorations:
        (annotations: Map<string, Annotation>, selectedShapeRefs: string[], visibleFrom: number, visibleTo: number) =>
        ({ tr, dispatch }) => {
          // TODO: Or should this be filtered outside the plugin?
          const filtered = new Map<string, Annotation>();

          for (const [uuid, annotation] of annotations) {
            if (!isZeroPoint(annotation.node)) {
              filtered.set(uuid, annotation);
            }
          }

          const meta: InitMeta = {
            type: "initialize",
            annotations: filtered,
            selectedShapeRefs,
            visibleFrom,
            visibleTo,
          };

          tr.setMeta(ANNOTATION_DECORATION_KEY, meta);

          dispatch?.(tr);

          return true;
        },

      applySavedAnnotations:
        (annotations: Map<string, Annotation>) =>
        ({ tr, dispatch }) => {
          const meta: SavedMeta = {
            type: "annotationsSaved",
            annotations,
          };

          tr.setMeta(ANNOTATION_DECORATION_KEY, meta);
          tr.setMeta("addToHistory", false);

          dispatch?.(tr);

          return true;
        },

      applyFilterUpdates:
        (selectedShapeRefs: string[]) =>
        ({ tr, dispatch }) => {
          const meta: FilterUpdateMeta = {
            type: "filterUpdated",
            selectedShapeRefs,
          };

          tr.setMeta(ANNOTATION_DECORATION_KEY, meta);

          dispatch?.(tr);

          return true;
        },

      applyViewportUpdates:
        (docRange: { from: number; to: number }) =>
        ({ tr, dispatch }) => {
          const { from, to } = docRange;

          const meta: ViewportMeta = {
            type: "viewportChanged",
            visibleFrom: from,
            visibleTo: to,
          };

          tr.setMeta(ANNOTATION_DECORATION_KEY, meta);

          dispatch?.(tr);

          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const { getAppearance } = this.options;

    function createDecoration(from: number, to: number, annotation: Annotation): Decoration {
      const { type, uuid } = annotation.node.properties;
      const shapeRef: string = annotation.node.shapeRef ?? "";

      const spec: AnnotationDecorationSpec = { _shapeRef: shapeRef, _uuid: uuid, _annotation: annotation };

      return Decoration.inline(
        from,
        to,
        {
          nodeName: "span",
          "data-annotation-type": type,
          "data-annotation-uuid": uuid,
          style: getHighlightStyle(getAppearance(shapeRef), annotation.node.properties),
        },
        { inclusiveEnd: true, ...spec },
      );
    }

    function createInitialDecorations(doc: Node, annotations: Map<string, Annotation>): Decoration[] {
      const decos: Decoration[] = [];

      for (const annotation of [...annotations.values()].toSorted(
        (a, b) => a.node.properties.selector.start - b.node.properties.selector.start,
      )) {
        const { start, end } = annotation.node.properties.selector;

        const from: number = indexToPosition(doc, start);
        const to: number = indexToPosition(doc, end + 1);

        // A range without text is kept, since a missing decoration counts as deleted on save
        const range: Range = (!ALLOW_ANNOTATION_OVERFLOW ? trimRangeToText(doc, from, to) : null) ?? { from, to };

        decos.push(createDecoration(range.from, range.to, annotation));
      }

      return decos;
    }

    /**
     * Shrinks the decorations touched by the transaction to their text, so they don't grow over inserted atoms or
     * new paragraphs. Decorations without text are removed.
     *
     * @param {DecorationSet} decorationSet - The decorations, already mapped through the transaction.
     * @param {Transaction} tr - The transaction that changed the document.
     * @returns {DecorationSet} The decorations with trimmed ranges.
     */
    function trimDecorationsToText(decorationSet: DecorationSet, tr: Transaction): DecorationSet {
      const doc: Node = tr.doc;
      const touched = new Set<Decoration>();

      tr.mapping.maps.forEach((stepMap, i) => {
        // Changed ranges in the coordinates of the final document
        const laterMapping: Mapping = tr.mapping.slice(i + 1);

        stepMap.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
          decorationSet
            .find(laterMapping.map(newStart, -1), laterMapping.map(newEnd, 1))
            .forEach((deco: Decoration) => touched.add(deco));
        });
      });

      let trimmedSet: DecorationSet = decorationSet;

      for (const deco of touched) {
        const range: Range | null = trimRangeToText(doc, deco.from, deco.to);

        if (range?.from === deco.from && range.to === deco.to) {
          continue;
        }

        trimmedSet = trimmedSet.remove([deco]);

        if (range) {
          const { _annotation: annotation } = deco.spec as AnnotationDecorationSpec;

          trimmedSet = trimmedSet.add(doc, [createDecoration(range.from, range.to, annotation)]);
        }
      }

      return trimmedSet;
    }

    return [
      new Plugin({
        key: ANNOTATION_DECORATION_KEY,
        state: {
          init(): AnnotationDecorationState {
            // Return empty state object at plugin initialization. Initial data are inserted with a custom 'initialization'
            // transaction. The reason for this is that during setup phase there are multiple transactions running
            // in the editor which might override the initial state.
            return {
              all: DecorationSet.empty,
              filtered: DecorationSet.empty,
              selectedShapeRefs: [],
              visibleFrom: 0,
              visibleTo: 0,
              revision: 0,
            };
          },

          apply(tr, oldDecorations): AnnotationDecorationState {
            const doc: Node = tr.doc;
            const meta: TransactionMeta = tr.getMeta(ANNOTATION_DECORATION_KEY);

            // On initialization, all decorations need to be created at first
            if (meta?.type === "initialize") {
              const decos: Decoration[] = createInitialDecorations(doc, meta.annotations);

              const newAll: DecorationSet = DecorationSet.create(doc, decos);
              const newFiltered: DecorationSet = createFilteredDecorations(
                newAll,
                {
                  selectedShapeRefs: meta.selectedShapeRefs,
                  visibleFrom: meta.visibleFrom,
                  visibleTo: meta.visibleTo,
                },
                tr,
              );

              return {
                all: newAll,
                filtered: newFiltered,
                selectedShapeRefs: meta.selectedShapeRefs,
                visibleFrom: meta.visibleFrom,
                visibleTo: meta.visibleTo,
                revision: oldDecorations.revision + 1,
              };
            } else if (meta?.type === "annotationsSaved") {
              // Swap the stored annotations in a single pass, since a save can affect all of them at once
              // (e.g. when text was inserted at the start of the document). Ranges stay as they are.
              const decos: Decoration[] = oldDecorations.all
                .map(tr.mapping, doc)
                .find()
                .map((deco: Decoration) => {
                  const saved: Annotation | undefined = meta.annotations.get((deco.spec as AnnotationDecorationSpec)._uuid);

                  return saved ? createDecoration(deco.from, deco.to, saved) : deco;
                });

              const newAll: DecorationSet = DecorationSet.create(doc, decos);
              const newFiltered: DecorationSet = createFilteredDecorations(newAll, oldDecorations, tr);

              return {
                ...oldDecorations,
                all: newAll,
                filtered: newFiltered,
                revision: oldDecorations.revision + 1,
              };
            } else if (meta?.type === "filterUpdated") {
              const newAll: DecorationSet = oldDecorations.all.map(tr.mapping, tr.doc);

              // Set of to-be-rendered decorations (viewport, annotation type filter etc.)
              const newFiltered: DecorationSet = createFilteredDecorations(
                newAll,
                {
                  ...oldDecorations,
                  selectedShapeRefs: meta.selectedShapeRefs,
                },
                tr,
              );

              return {
                ...oldDecorations,
                selectedShapeRefs: meta.selectedShapeRefs,
                all: newAll,
                filtered: newFiltered,
              };
            } else if (meta?.type === "viewportChanged") {
              const newAll: DecorationSet = oldDecorations.all.map(tr.mapping, tr.doc);

              // Set of to-be-rendered decorations (viewport, annotation type filter etc.)
              const newFiltered: DecorationSet = createFilteredDecorations(
                newAll,
                {
                  selectedShapeRefs: oldDecorations.selectedShapeRefs,
                  visibleFrom: meta.visibleFrom,
                  visibleTo: meta.visibleTo,
                },
                tr,
              );

              return {
                ...oldDecorations,
                visibleFrom: meta.visibleFrom,
                visibleTo: meta.visibleTo,
                all: newAll,
                filtered: newFiltered,
              };
            }

            // Handle AddAnnotationStep / RemoveAnnotationStep / UpdateAnnotationStep (and their undo/redo inverses).
            // Because these are actual Steps, the history plugin records and inverts them
            // automatically — no special undo handling needed here.
            let newAll: DecorationSet = oldDecorations.all;
            let decorationsChanged: boolean = false;

            // Map first so existing decorations move into post-transaction coordinate space.
            // AddAnnotationStep positions (including those from undo of eviction) are in
            // post-transaction space and must be added after this remap, not before.
            newAll = newAll.map(tr.mapping, doc);

            if (!ALLOW_ANNOTATION_OVERFLOW && tr.docChanged) {
              newAll = trimDecorationsToText(newAll, tr);
            }

            // Loop over transaction steps to discover if any of them are annotation steps.
            for (const step of tr.steps) {
              if (step instanceof AddAnnotationStep) {
                const { annotationFrom, annotationTo, annotation } = step;

                const newDeco: Decoration = createDecoration(annotationFrom, annotationTo, annotation);

                newAll = newAll.add(doc, [newDeco]);
                decorationsChanged = true;
              } else if (step instanceof RemoveAnnotationStep) {
                const { annotation } = step;

                const toRemove: Decoration[] = findDecorationsByUuid(newAll, annotation.node.properties.uuid);
                newAll = newAll.remove(toRemove);
                decorationsChanged = true;
              } else if (step instanceof UpdateAnnotationStep) {
                const { newAnnotation } = step;

                const toReplace: Decoration[] = findDecorationsByUuid(newAll, newAnnotation.node.properties.uuid);

                // The decoration can be gone when the step is replayed by undo/redo (e.g. its text was deleted)
                if (toReplace.length === 0) {
                  continue;
                }

                const { from, to } = toReplace[0];

                newAll = newAll.remove(toReplace).add(doc, [createDecoration(from, to, newAnnotation)]);
                decorationsChanged = true;
              }
            }

            // Remap stored viewport bounds so the filter window stays accurate after
            // insertions/deletions that shift document positions.
            const newVisibleFrom: number = tr.docChanged
              ? tr.mapping.map(oldDecorations.visibleFrom)
              : oldDecorations.visibleFrom;
            const newVisibleTo: number = tr.docChanged ? tr.mapping.map(oldDecorations.visibleTo) : oldDecorations.visibleTo;

            let newFiltered: DecorationSet = oldDecorations.filtered;

            if (decorationsChanged || tr.docChanged) {
              // Rebuilt on every change: text moving into the viewport after a large deletion would otherwise lack
              // decorations until the next scroll
              newFiltered = createFilteredDecorations(
                newAll,
                { ...oldDecorations, visibleFrom: newVisibleFrom, visibleTo: newVisibleTo },
                tr,
              );
            }

            return {
              ...oldDecorations,
              all: newAll,
              filtered: newFiltered,
              visibleFrom: newVisibleFrom,
              visibleTo: newVisibleTo,
              revision: decorationsChanged ? oldDecorations.revision + 1 : oldDecorations.revision,
            };
          },
        },
        props: {
          decorations(state) {
            // Only the filtered annotations should be rendered
            return this.getState(state)?.filtered ?? DecorationSet.empty;
          },
        },

        appendTransaction(
          transactions: readonly Transaction[],
          oldState: EditorState,
          newState: EditorState,
        ): Transaction | null {
          // Undo/redo transactions are handled by history replaying the steps we
          // already emitted — re-running detection here would misread those
          // corrections as new changes and emit spurious counter-steps.
          if (transactions.some(isHistoryTransaction)) {
            return null;
          }

          // Only perform calculations when the document actually changed
          if (!transactions.some((tr) => tr.docChanged)) {
            return null;
          }

          const oldPluginState = ANNOTATION_DECORATION_KEY.getState(oldState);
          const newPluginState = ANNOTATION_DECORATION_KEY.getState(newState);

          if (!oldPluginState || !newPluginState) {
            console.error("Old or new plugin state not found");

            return null;
          }

          // UUIDS by annotations that were explicitly removed and are already handled in the apply() section —
          // These are intentional user removals, no partial/complete deletions by text operations.
          const explicitlyRemovedUuids = new Set<string>(
            transactions
              .flatMap((tr) => tr.steps)
              .filter((step): step is RemoveAnnotationStep => step instanceof RemoveAnnotationStep)
              .map((step) => step.annotation.node.properties.uuid),
          );

          // Create maps (faster/easier to compare)
          const oldDecoMap = new Map<string, Decoration>(
            oldPluginState.all.find().map((d) => [(d.spec as AnnotationDecorationSpec)._uuid, d]),
          );
          const newDecoMap = new Map<string, Decoration>(
            newPluginState.all.find().map((d) => [(d.spec as AnnotationDecorationSpec)._uuid, d]),
          );

          // Compose all mappings that happened in the transactions so far so we can test whether individual
          // decoration boundaries landed inside a deleted range.
          const composedMapping: Mapping = new Mapping();

          for (const t of transactions) {
            composedMapping.appendMapping(t.mapping);
          }

          // Create new Transaction object
          const tr: Transaction = newState.tr;

          for (const [uuid, oldDeco] of oldDecoMap) {
            // Skip explicitly removed UUIDs, they are handled in the apply() section
            if (explicitlyRemovedUuids.has(uuid)) {
              continue;
            }

            // The annotation is carried by the steps so that undo can restore the decoration together with its data
            const { _annotation: annotation } = oldDeco.spec as AnnotationDecorationSpec;

            const newDeco: Decoration | undefined = newDecoMap.get(uuid);

            if (!newDeco) {
              // Completely removed by a delete operations — add Remove step so history can
              // invert it to Add on undo, restoring the decoration with the text.
              tr.step(new RemoveAnnotationStep(annotation, oldDeco.from, oldDeco.to));
            } else if (isClippedBy(oldDeco, composedMapping)) {
              // A boundary was clipped (landed inside a deleted range and snapped
              // to the deletion start). Pure shifts — deletions entirely before the
              // decoration — have deleted=false for both endpoints and are skipped.
              // Add Remove(old) + Add(new) steps so history records the exact range
              // change. On undo, the inverse steps Remove(new) + Add(old) run
              // inside apply() (map-first order): the wrong-mapped decoration is
              // removed by UUID, then the original range is re-added at positions
              // that are valid again in the restored doc.
              tr.step(new RemoveAnnotationStep(annotation, oldDeco.from, oldDeco.to));
              tr.step(new AddAnnotationStep(annotation, newDeco.from, newDeco.to));
            }
          }

          return tr.steps.length > 0 ? tr : null;
        },
      }),
    ];
  },
});
