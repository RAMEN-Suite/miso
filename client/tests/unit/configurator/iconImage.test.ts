import { describe, expect, test } from "vitest";
import { testConfig, testShapeRefByType } from "../../fixtures/config";
import { checkConfig } from "../../../src/schemas/misoConfig.schema";
import { isDataUrl, svgFromDataUrl, svgToDataUrl } from "../../../src/configurator/utils/iconImage";

const SVG = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">\n  <path d="M12 8V21" stroke="#305be8"/>\n</svg>`;

describe("icon images", () => {
  test("SVG markup survives the round trip through a data URL", () => {
    const url: string = svgToDataUrl(SVG);

    expect(url.startsWith("data:image/svg+xml,")).toBe(true);
    expect(isDataUrl(url)).toBe(true);
    expect(svgFromDataUrl(url)).toBe(SVG);
  });

  test("links and raster images have no SVG markup", () => {
    expect(isDataUrl("https://example.org/icon.svg")).toBe(false);
    expect(svgFromDataUrl("https://example.org/icon.svg")).toBeUndefined();
    expect(svgFromDataUrl("data:image/png;base64,iVBORw0KGgo=")).toBeUndefined();
    expect(svgFromDataUrl(`data:image/svg+xml;base64,${btoa(SVG)}`)).toBeUndefined();
    expect(svgFromDataUrl("data:image/svg+xml,%E0%A4%A")).toBeUndefined();
  });

  test("the config accepts Lucide and image icons, but no raw SVG", () => {
    const iconFindings = (icon: unknown) => {
      const config = structuredClone(testConfig.config);
      const shapeRef: string = testShapeRefByType.add;

      config.elements.annotations[shapeRef].appearance = { icon } as never;

      // Format problems name the path in their message
      return checkConfig(config).findings.filter((finding) => `${finding.path} ${finding.message}`.includes(".icon"));
    };

    expect(iconFindings("folder-open")).toEqual([]);
    expect(iconFindings({ kind: "url", url: svgToDataUrl(SVG) })).toEqual([]);
    expect(iconFindings({ kind: "svg", svg: SVG })).toEqual([expect.objectContaining({ severity: "problem" })]);
  });
});
