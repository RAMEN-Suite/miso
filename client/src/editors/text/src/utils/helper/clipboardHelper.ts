import { Fragment, Node as PmNode, Schema, Slice } from "@tiptap/pm/model";

/**
 * Collapses a pasted slice to plain text, so pasting stays simple until paragraphs and line breaks are supported.
 *
 * Block boundaries and line breaks become spaces so adjacent words don't merge. Annotations are dropped.
 *
 * @param {Slice} slice - The parsed clipboard slice from `transformPasted`.
 * @param {Schema} schema - The active editor schema.
 * @returns {Slice} An inline-text slice, or `Slice.empty` if there is no text.
 */
export function pastedSliceToRawText(slice: Slice, schema: Schema): Slice {
  const NON_BREAKING_SPACE: string = String.fromCharCode(0xa0);

  const leafText = (leaf: PmNode): string => (leaf.type === schema.nodes.hardBreak ? " " : "");
  const text: string = slice.content.textBetween(0, slice.content.size, " ", leafText).replaceAll(NON_BREAKING_SPACE, " ");

  if (text.length === 0) {
    return Slice.empty;
  }

  // Open depth 0 on both ends -> the text merges into the current textblock at the cursor.
  return new Slice(Fragment.from(schema.text(text)), 0, 0);
}
