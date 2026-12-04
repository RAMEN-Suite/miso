import type { ContentMedium } from "../../models/types";

/**
 * Selectors of annotations: which part of the annotated Content an annotation covers (`selector` of RAMEN's
 * Annotation base node, types named after the Web Annotation data model). RAMEN core only requires a `type`; the rest
 * is checked here, per medium of the annotated Content.
 *
 * A new selector type needs its interface in {@linkcode SelectorByMedium} and an entry in
 * {@linkcode SELECTOR_BY_MEDIUM} (the compiler asks for it).
 *
 * Mirrored on the server (`server/src/utils/selector.ts`), keep both in sync. The functions at the end are client only.
 *
 * @packageDocumentation
 */

/**
 * A char position in a text.
 * - Range: `start` and `end` are the first and last char, both inclusive.
 * - Zero point (between two chars, e.g. a line break): `start === end`, the offset of the char it stands before.
 */
export interface TextPositionSelector {
  type: "TextPositionSelector";
  start: number;
  end: number;
}

/** The selector of annotations on a Content of each medium. Media without an entry have no selector yet. */
export interface SelectorByMedium {
  text: TextPositionSelector;
}

/** The media whose annotations have a selector */
export type SelectorMedium = keyof SelectorByMedium & ContentMedium;

/** The selectors the app writes and checks */
export type Selector = SelectorByMedium[SelectorMedium];

/** The selector type of a medium and its check, which returns the problems of a selector of that type */
interface SelectorDefinition {
  type: Selector["type"];
  check: (selector: Record<string, unknown>) => string[];
}

/** The selector definition of each medium */
const SELECTOR_BY_MEDIUM: Readonly<{ [M in SelectorMedium]: SelectorDefinition & { type: SelectorByMedium[M]["type"] } }> = {
  text: { type: "TextPositionSelector", check: checkTextPositionSelector },
};

/**
 * Checks the selector of an annotation on a Content: an object of the selector type of the Content's medium, valid for
 * that type. Media without a selector type accept any known one.
 *
 * @param {unknown} selector - The selector.
 * @param {ContentMedium} medium - The medium of the annotated Content.
 * @returns {string[]} The problems, empty if the selector is valid.
 */
export function checkSelector(selector: unknown, medium: ContentMedium): string[] {
  if (!isPlainObject(selector)) {
    return ["The selector must be an object."];
  }

  const expected: SelectorDefinition | undefined = (SELECTOR_BY_MEDIUM as Partial<Record<ContentMedium, SelectorDefinition>>)[
    medium
  ];

  if (expected && selector.type !== expected.type) {
    return [`Annotations on ${medium} content need a ${expected.type}, found '${String(selector.type)}'.`];
  }

  const definition: SelectorDefinition | undefined = Object.values<SelectorDefinition>(SELECTOR_BY_MEDIUM).find(
    ({ type }) => type === selector.type,
  );

  if (!definition) {
    return [`Unknown selector type '${String(selector.type)}'.`];
  }

  return definition.check(selector);
}

/**
 * Checks a `TextPositionSelector`: `start` and `end` are positions, `start` is not after `end`, no other properties.
 *
 * @param {Record<string, unknown>} selector - The selector, its `type` already checked.
 * @returns {string[]} The problems, empty if the selector is valid.
 */
function checkTextPositionSelector(selector: Record<string, unknown>): string[] {
  const problems: string[] = [];

  for (const key of ["start", "end"]) {
    if (!isPosition(selector[key])) {
      problems.push(`Selector property '${key}' must be an integer of at least 0.`);
    }
  }

  if (isPosition(selector.start) && isPosition(selector.end) && selector.start > selector.end) {
    problems.push("Selector property 'start' must not be greater than 'end'.");
  }

  for (const key of Object.keys(selector)) {
    if (!["type", "start", "end"].includes(key)) {
      problems.push(`Selector property '${key}' is not allowed for a TextPositionSelector.`);
    }
  }

  return problems;
}

/**
 * Checks that a text selector lies within its text: `end` (inclusive) before the end of the text, or a zero point
 * (`start === end`) right after the last character.
 *
 * @param {unknown} selector - The selector; one that isn't a valid text selector is left to {@linkcode checkSelector}.
 * @param {number} length - The length of the text.
 * @returns {string | undefined} The problem, `undefined` if the selector lies within the text.
 */
export function checkTextRange(selector: unknown, length: number): string | undefined {
  if (!isPlainObject(selector) || !isPosition(selector.start) || !isPosition(selector.end)) {
    return undefined;
  }

  if (selector.end < length || (selector.start === selector.end && selector.end === length)) {
    return undefined;
  }

  return `The selector ends at ${selector.end}, beyond the text (${length} characters).`;
}

/**
 * Creates a `TextPositionSelector`. Client only, not mirrored on the server.
 *
 * @param {number} start - The first char of a range, or the offset of a zero point.
 * @param {number} end - The last char of a range (inclusive), or the offset of a zero point.
 * @returns {TextPositionSelector} The selector.
 */
export function createTextPositionSelector(start: number, end: number): TextPositionSelector {
  return { type: "TextPositionSelector", start, end };
}

/**
 * Whether a value is a plain object (not `null`, not a list).
 *
 * @param {unknown} value - The value.
 * @returns {boolean} `true` for plain objects.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Whether a value is a char position: an integer that is not negative.
 *
 * @param {unknown} value - The value.
 * @returns {boolean} `true` for positions.
 */
function isPosition(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}
