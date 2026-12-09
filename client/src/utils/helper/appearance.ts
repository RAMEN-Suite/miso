import type {
  MarkerStyle,
  ModelAnnotationShape,
  TextAnnotationAppearance,
  TextEditorSettings,
} from "../../models/types";
import { findAttribute } from "./modelHelper";

/**
 * The appearance of text editor settings, whatever their extent.
 *
 * @param {TextEditorSettings | undefined} settings - The `editors.text` settings of an entry.
 * @returns {TextAnnotationAppearance | undefined} The appearance; `undefined` without one (always for `blocks`).
 */
export function textAppearanceOf(settings: TextEditorSettings | undefined): TextAnnotationAppearance | undefined {
  return settings?.extent === "blocks" ? undefined : settings?.appearance;
}

/**
 * Converts the text appearance of an annotation shape (in its `editors.text` settings) to the one the text editor reads:
 * the attribute refs of the variants and of a math marker resolved to the property names the annotation data are
 * keyed by. Variants whose ref can't be resolved are left out (the config check warns about them).
 *
 * @param {ModelAnnotationShape} shape - The annotation shape.
 * @param {TextEditorSettings} settings - Its text editor settings.
 * @returns {TextAnnotationAppearance | undefined} The appearance for the editor; `undefined` without one (always for
 *   `blocks`).
 */
export function toEditorAppearance(
  shape: ModelAnnotationShape,
  settings: TextEditorSettings,
): TextAnnotationAppearance | undefined {
  const appearance: TextAnnotationAppearance | undefined = textAppearanceOf(settings);

  if (!appearance) {
    return undefined;
  }

  const toPropertyName = (attributeRef: string): string | undefined => findAttribute(shape, attributeRef)?.name;
  const resolveMarker = (marker: MarkerStyle | undefined): MarkerStyle | undefined => {
    if (marker?.kind === "math") {
      return { ...marker, property: toPropertyName(marker.property) ?? marker.property };
    } else {
      return marker;
    }
  };

  return {
    ...appearance,
    marker: resolveMarker(appearance.marker),
    variants: appearance.variants?.flatMap((variant) => {
      const property: string | undefined = toPropertyName(variant.property);
      const values = Object.fromEntries(
        Object.entries(variant.values).map(([value, override]) => [
          value,
          { ...override, marker: resolveMarker(override.marker) },
        ]),
      );

      return property ? [{ property, values }] : [];
    }),
  };
}
