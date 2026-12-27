import type { Request } from "express";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { ModelAnnotationShape } from "../../../src/models/types.js";
import { familyRefOf, findShape, getNodeAttributes, getShapeProperties } from "../../../src/utils/modelHelper.js";
import {
  createSystemStamp,
  getSystemAttributeNames,
  stampSystemAttributes,
  type SystemAttributeNames,
  type SystemStamp,
} from "../../../src/utils/systemAttributes.js";
import { testContext as context, testRefs as refs } from "../../fixtures/modelContext.js";

/** The system attributes of the test model's Letter */
const letterNames: SystemAttributeNames = { CREATED_AT: "createdAt", MODIFIED_AT: "modifiedAt", CREATED_BY: "createdBy" };

/** A write by a known user */
const stamp: SystemStamp = { now: "2026-12-22T10:00:00.000Z", user: "editor" };

afterEach(() => {
  vi.useRealTimers();
});

describe("createSystemStamp", () => {
  test("takes the current time in UTC and no user yet", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T11:00:00+01:00"));

    // The request isn't read yet (no user source), so an empty one stands in for it
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    expect(createSystemStamp({} as Request)).toEqual({ now: "2026-12-22T10:00:00.000Z", user: undefined });
  });
});

describe("getSystemAttributeNames", () => {
  test("maps the system attributes of a node type, inherited ones included", () => {
    expect(getSystemAttributeNames(context, getNodeAttributes(context, refs.volume))).toEqual({
      CREATED_AT: "createdAt",
      MODIFIED_AT: "modifiedAt",
    });
  });

  test("maps the system attributes of an annotation shape", () => {
    const shape: ModelAnnotationShape | undefined = findShape(context, refs.persName);
    const attributes = shape ? [...getNodeAttributes(context, familyRefOf(shape)), ...getShapeProperties(shape)] : [];

    expect(getSystemAttributeNames(context, attributes)).toEqual({ MODIFIED_AT: "editedAt" });
  });

  test("is empty without mapped attributes", () => {
    expect(getSystemAttributeNames(context, getNodeAttributes(context, refs.draft))).toEqual({});
  });
});

describe("stampSystemAttributes", () => {
  test("sets all system attributes on creation, replacing the client's values", () => {
    const properties = { title: "Brief", createdAt: "1999-01-01T00:00:00Z", modifiedAt: "x", createdBy: "someone" };

    expect(stampSystemAttributes(properties, letterNames, "created", stamp)).toEqual({
      title: "Brief",
      createdAt: stamp.now,
      modifiedAt: stamp.now,
      createdBy: "editor",
    });
  });

  test("sets only MODIFIED_AT on updates and drops the client's CREATED_* values, which the write query keeps", () => {
    const properties = { title: "Brief", createdAt: "1999-01-01T00:00:00Z", createdBy: "someone" };

    expect(stampSystemAttributes(properties, letterNames, "modified", stamp)).toEqual({
      title: "Brief",
      modifiedAt: stamp.now,
    });
  });

  test("leaves CREATED_BY out while the user is unknown", () => {
    expect(stampSystemAttributes({}, letterNames, "created", { ...stamp, user: undefined })).toEqual({
      createdAt: stamp.now,
      modifiedAt: stamp.now,
    });
  });

  test("changes nothing without system attributes", () => {
    expect(stampSystemAttributes({ title: "Brief" }, {}, "created", stamp)).toEqual({ title: "Brief" });
  });
});
