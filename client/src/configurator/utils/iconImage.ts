/** Prefix of an embedded SVG image in percent-encoding (RFC 2397) */
const SVG_DATA_URL_PREFIX = "data:image/svg+xml," as const;

/**
 * Whether an image URL embeds the image (`data:`) instead of linking to it.
 *
 * @param {string} url - The URL.
 * @returns {boolean} `true` for a data URL.
 */
export function isDataUrl(url: string): boolean {
  return url.trimStart().toLowerCase().startsWith("data:");
}

/**
 * The SVG markup of an embedded SVG image.
 *
 * @param {string} url - The image URL.
 * @returns {string | undefined} The markup, `undefined` for links, other data URLs (e.g. base64) and malformed ones.
 */
export function svgFromDataUrl(url: string): string | undefined {
  const trimmed: string = url.trim();

  if (!trimmed.startsWith(SVG_DATA_URL_PREFIX)) {
    return undefined;
  }

  try {
    return decodeURIComponent(trimmed.slice(SVG_DATA_URL_PREFIX.length));
  } catch {
    return undefined;
  }
}

/**
 * Embeds SVG markup as a data URL. Percent-encoded rather than base64, so it stays shorter for SVG text.
 *
 * @param {string} markup - The SVG markup.
 * @returns {string} The data URL.
 */
export function svgToDataUrl(markup: string): string {
  return SVG_DATA_URL_PREFIX + encodeURIComponent(markup.trim());
}
