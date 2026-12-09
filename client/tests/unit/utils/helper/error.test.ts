import { describe, expect, test } from "vitest";
import { RAMEN_INSTANCE_ERROR, VALIDATION_ERROR } from "@ramen-suite/core";
import type { ElementDiagnostic } from "../../../../src/models/types";
import { summarizeDiagnostics } from "../../../../src/utils/helper/error";

/** A diagnostic with core's message "raw <code>" */
function diagnostic(code: string, attribute?: string): ElementDiagnostic {
  return { severity: "error", code, message: `raw ${code}`, attribute };
}

describe("summarizeDiagnostics", () => {
  test("describes the common findings in plain words", () => {
    expect(summarizeDiagnostics([diagnostic(RAMEN_INSTANCE_ERROR.ANNOTATION_RELATION_CARDINALITY)])).toBe(
      "An annotation has too few or too many references.",
    );
    expect(summarizeDiagnostics([diagnostic(VALIDATION_ERROR.INSTANCE_PROPERTY_REQUIRED, "date")])).toBe('"date" is required.');
    expect(summarizeDiagnostics([diagnostic(VALIDATION_ERROR.INSTANCE_PROPERTY_TYPE_INVALID, "n")])).toBe(
      '"n" has a value of the wrong type.',
    );
  });

  test("keeps core's message for other findings", () => {
    expect(summarizeDiagnostics([diagnostic("SOMETHING_ELSE")])).toBe("raw SOMETHING_ELSE");
  });

  test("shows each message once and counts the rest", () => {
    const required: ElementDiagnostic[] = ["a", "b", "c", "d"].map((name) =>
      diagnostic(VALIDATION_ERROR.INSTANCE_PROPERTY_REQUIRED, name),
    );
    const repeated: ElementDiagnostic = diagnostic(RAMEN_INSTANCE_ERROR.ANNOTATION_RELATION_CARDINALITY);

    expect(summarizeDiagnostics([repeated, repeated])).toBe("An annotation has too few or too many references.");
    expect(summarizeDiagnostics(required)).toBe('"a" is required. · "b" is required. · "c" is required. · ... and 1 more');
  });
});
