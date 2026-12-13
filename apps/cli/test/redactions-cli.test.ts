import { describe, expect, it } from "vite-plus/test";
import type { Redaction } from "@ossclip/core";
import { compileRedactPattern, mergeRedactions } from "../src/produce";
import { shouldRunOcrScan } from "../src/produce/flag-resolvers";

describe("redaction pure helpers", () => {
  it("compileRedactPattern validates and compiles regex strings", () => {
    const re = compileRedactPattern("MY_TOK_[0-9]{4}");
    expect(re.test("MY_TOK_1234")).toBe(true);
    expect(() => compileRedactPattern("")).toThrow(/non-empty/);
    expect(() => compileRedactPattern("(")).toThrow(/--redact-pattern invalid regex/);
  });

  it("mergeRedactions lets manual overrides replace matching auto ids and keeps distinct entries", () => {
    const auto: Redaction[] = [
      {
        id: "redact-auto-0",
        srcStart: 0,
        srcEnd: 2,
        rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 },
        style: "blur",
        source: "auto",
      },
      {
        id: "redact-auto-1",
        srcStart: 3,
        srcEnd: 5,
        rect: { x: 0.2, y: 0.3, w: 0.2, h: 0.05 },
        style: "blur",
        source: "auto",
      },
    ];
    const manual: Redaction[] = [
      {
        id: "redact-auto-0",
        srcStart: 0,
        srcEnd: 2,
        rect: { x: 0.1, y: 0.1, w: 0.25, h: 0.06 },
        style: "solid",
        source: "manual",
      },
      {
        id: "manual-1",
        srcStart: 4,
        srcEnd: 6,
        rect: { x: 0.5, y: 0.5, w: 0.1, h: 0.05 },
        style: "pixelate",
        source: "manual",
      },
    ];
    const merged = mergeRedactions(auto, manual);
    expect(merged.map((r) => r.id)).toEqual(["redact-auto-1", "redact-auto-0", "manual-1"]);
    expect(merged.find((r) => r.id === "redact-auto-0")?.style).toBe("solid");
  });
  it("shouldRunOcrScan only enables OCR when --redact or --redact-pii is selected", () => {
    expect(shouldRunOcrScan(false, undefined)).toBe(false);
    expect(shouldRunOcrScan(false, false)).toBe(false);
    expect(shouldRunOcrScan(true, undefined)).toBe(true);
    expect(shouldRunOcrScan(false, true)).toBe(true);
    expect(shouldRunOcrScan(true, true)).toBe(true);
  });
});
