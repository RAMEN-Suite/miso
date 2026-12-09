import { describe, expect, test } from "vitest";
import { DataTypes, RAMEN_ELEMENT, RamenModel } from "@ramen-suite/core";
import type { ModelContext } from "../../../../src/models/types";
import { parseMisoConfig } from "../../../../src/schemas/misoConfig.schema";
import { formatPropertyValue } from "../../../../src/utils/helper/helper";
import { createModelContext, getNodeAttributes } from "../../../../src/utils/helper/modelHelper";
import { addNativeShapes } from "../../../fixtures/nativeMappings";

/** A Letter with a date, a date-time and a list of dates */
function buildTemporalTestModel() {
  const edition = RamenModel.create("Format test");
  const letter = edition.createNode({ name: "Letter", refines: RAMEN_ELEMENT.COLLECTION }).element;
  const text = edition.createNode({ name: "Text", refines: RAMEN_ELEMENT.CONTENT }).element;
  const formatted = (name: string, format: string) =>
    edition.createDataType({
      name,
      baseType: DataTypes.String,
      constraints: [{ id: `${name}FormatConstraint`, name: "format", language: "format", expression: format }],
    }).element;
  const date = formatted("IsoDate", "date");
  const dateTime = formatted("IsoDateTime", "date-time");
  const optional = { lowerBound: 0, upperBound: 1 };
  edition.createAttribute(letter, { name: "sent", typeId: date.id, bounds: optional });
  edition.createAttribute(letter, { name: "edited", typeId: dateTime.id, bounds: optional });
  edition.createAttribute(letter, { name: "copies", typeId: date.id, bounds: { lowerBound: 0, upperBound: -1 } });
  const { mappings, classifiers } = addNativeShapes(edition, text);
  const { config, model } = parseMisoConfig({
    $schema: "https://ramen-schema.org/miso/1.0.0/config.schema.json",
    id: "formatTest",
    model: edition.export(),
    general: { templates: [] },
    elements: { classifiers, annotations: {} },
    editors: { text: { mappings } },
  });
  const context: ModelContext = createModelContext(config, model);
  // Without the base node's attributes, only the three above
  const [sent, edited, copies] = getNodeAttributes(context, `${edition.getModel().id}:${letter.id}`, true);

  return { context, sent, edited, copies };
}

/** The expected text, built with the same options so the test doesn't depend on the machine's locale */
function expectedDate(iso: string, withTime: boolean = false): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: withTime ? "short" : undefined,
    timeZone: "UTC",
  }).format(new Date(iso));
}

describe("formatPropertyValue", () => {
  const { context, sent, edited, copies } = buildTemporalTestModel();

  test("an object as JSON", () => {
    expect(formatPropertyValue({ a: 1 })).toBe('{"a":1}');
  });

  test("the items of a list one by one, objects as JSON", () => {
    expect(formatPropertyValue([{ a: 1 }, { b: "x" }])).toBe('{"a":1}, {"b":"x"}');
    expect(formatPropertyValue([1, "two", true])).toBe("1, two, Yes");
  });

  test("no value and an empty list as a dash", () => {
    expect(formatPropertyValue(null)).toBe("—");
    expect(formatPropertyValue([])).toBe("—");
  });

  test("Booleans as Yes and No", () => {
    expect(formatPropertyValue(true)).toBe("Yes");
    expect(formatPropertyValue(false)).toBe("No");
  });

  test("a date in the browser's locale", () => {
    expect(formatPropertyValue("1523-03-07", context, sent)).toBe(expectedDate("1523-03-07"));
    expect(formatPropertyValue("1523-03-07", context, sent)).not.toBe("1523-03-07");
  });

  test("a date-time keeps the wall clock it was stored with", () => {
    const formatted: string = formatPropertyValue("1523-03-07T23:30:00.000Z", context, edited);

    expect(formatted).toBe(expectedDate("1523-03-07T23:30:00.000Z", true));
    expect(formatted).toContain(expectedDate("1523-03-07"));
  });

  test("the items of a list of dates one by one", () => {
    expect(formatPropertyValue(["1523-03-07", "1524-01-01"], context, copies)).toBe(
      `${expectedDate("1523-03-07")}, ${expectedDate("1524-01-01")}`,
    );
  });

  test("a stored value that isn't a valid date as it is", () => {
    expect(formatPropertyValue("um 1523", context, sent)).toBe("um 1523");
  });

  test("a date-like string without its attribute as it is", () => {
    expect(formatPropertyValue("1523-03-07")).toBe("1523-03-07");
  });
});
