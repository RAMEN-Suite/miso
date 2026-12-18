import type { ContentMedium } from "../models/types";

/**
 * The attribute holding the body of a Content, per medium (e.g. the `text` of a text Content). It is edited by the
 * medium's editor, never as one of the Content's properties. A fixed convention, never configurable. Mirrored in
 * `server/src/constants.ts`.
 */
export const MEDIUM_ATTRIBUTES: Readonly<Partial<Record<ContentMedium, string>>> = {
  text: "text",
};
