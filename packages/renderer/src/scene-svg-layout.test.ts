import { describe, expect, it } from "vitest";
import { defaultTheme } from "@ossclip/core/browser";
import { renderMetricChart } from "./ffmpeg-scene-overlays-extra-svg";
import { renderValidationChecklist } from "./ffmpeg-scene-overlays-svg";

describe("scene overlay SVG layout guards", () => {
  it("preserves decimal counter values and shrinks long MetricChart titles to avoid overlap", () => {
    const res = renderMetricChart({
      props: {
        title: "VERCEL FUNCTIONS",
        chartType: "bar",
        counterTarget: 4.5,
        counterSuffix: " MB",
        data: [
          { label: "FN", value: 4.5 },
          { label: "MAX", value: 4.5 },
        ],
      },
      theme: defaultTheme,
      width: 460,
      height: 320,
      edits: {},
    });

    expect(res.body).toContain(">4.5 MB</text>");
    expect(res.body).not.toContain(">5 MB</text>");
    const titleFontMatch = /font-size="(\d+(?:\.\d+)?)"[^>]*>VERCEL FUNCTIONS<\/text>/.exec(res.body);
    expect(titleFontMatch).not.toBeNull();
    expect(Number(titleFontMatch![1])).toBeLessThan(26);
  });

  it("shrinks wide ValidationChecklist titles so they never collide with the status pill", () => {
    const res = renderValidationChecklist({
      props: {
        title: "SERVER VALIDATION",
        status: "Verified",
        items: [
          { text: "Auth & Permissions", state: "check" },
          { text: "File Size", state: "check" },
        ],
      },
      theme: defaultTheme,
      width: 460,
      height: 400,
      edits: {},
    });

    const titleFontMatch = /font-size="(\d+(?:\.\d+)?)"[^>]*>SERVER VALIDATION<\/text>/.exec(res.body);
    expect(titleFontMatch).not.toBeNull();
    expect(Number(titleFontMatch![1])).toBeLessThan(34);
  });
});
