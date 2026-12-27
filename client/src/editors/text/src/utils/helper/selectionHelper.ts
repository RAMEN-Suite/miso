import { Selection } from "@tiptap/pm/state";
import { AnnotationExtent, ModelAnnotationShape } from "../../external";
import type { TextConfigLookups } from "../../config/lookups";
import type { TextAnnotationRepresentation } from "../../models/types";
import AnnotationRangeError from "../errors/annotationRange.error";

/**
 * Checks if the currently selected text is valid for creating an annotation of the given shape.
 * If the text selection is not valid, it throws an `AnnotationRangeError` with a descriptive error message.
 *
 * @param {Selection | undefined} selection - The current Selection of the editor.
 * @param {ModelAnnotationShape} shape - The annotation shape to validate against.
 * @param {TextConfigLookups} lookups - What the editor reads from the config.
 * @returns {boolean} True if the text selection is valid, false otherwise.
 * @throws {AnnotationRangeError} If the text selection is not valid.
 */
export function validateSelection(
  selection: Selection | undefined,
  shape: ModelAnnotationShape,
  { getAnnotationRepresentation, getAnnotationExtent }: TextConfigLookups,
): boolean {
  if (!selection) {
    throw new AnnotationRangeError("No valid text selected.");
  }

  const isCaret: boolean = selection.empty;
  const representation: TextAnnotationRepresentation = getAnnotationRepresentation(shape);
  const extent: AnnotationExtent = getAnnotationExtent(shape);
  // Line breaks and zero-points have no text, so a selection of only those would be saved with start after end
  const hasText: boolean = selection.$from.doc.textBetween(selection.from, selection.to) !== "";

  if (!hasText && extent === "range" && representation === "inline") {
    throw new AnnotationRangeError("Select some text to annotate.");
  }

  if (!isCaret && extent === "zeroPoint") {
    throw new AnnotationRangeError("To create zero-point annotations, place the caret between two characters");
  }

  return true;
}
