import { describe, expect, it } from "vite-plus/test";
import { defaultTheme, type SceneCue } from "@ossclip/core/browser";
import { renderSceneGraphicSvg } from "../src/ffmpeg-scene-svg";

const PORTRAIT = { width: 1080, height: 1920 };

const makeCue = (
  component: SceneCue["component"],
  props: Record<string, unknown>,
  elements?: SceneCue["elements"],
): SceneCue => ({
  id: "test-1",
  kind: "added",
  component,
  layout: "blurred-behind",
  props,
  startSec: 0,
  endSec: 3,
  ...(elements ? { elements } : {}),
});

describe("reusable overlay SVG renderers", () => {
  it("renders TechBadge with title, subtitle, and respects element hide/transform edits", () => {
    const cue = makeCue(
      "TechBadge",
      { title: "Next.js", subtitle: "App Router", icon: "nextjs", tone: "accent" },
      { subtitle: { hidden: true }, title: { dx: 12, dy: -4, scale: 1.1 } },
    );
    const svg = renderSceneGraphicSvg(cue, defaultTheme, PORTRAIT);
    expect(svg).not.toBeNull();
    expect(svg).toContain("<svg");
    expect(svg).toContain("Next.js");
    expect(svg).not.toContain("App Router");
    expect(svg).toContain("scale(1.1)");
  });

  it("renders TechBadge with custom logoUrl as an embedded SVG image", () => {
    const cue = makeCue("TechBadge", {
      title: "Stripe",
      subtitle: "Payments API",
      logoUrl: "https://example.com/stripe.png",
      tone: "accent",
    });
    const svg = renderSceneGraphicSvg(cue, defaultTheme, PORTRAIT);
    expect(svg).not.toBeNull();
    expect(svg).toContain("<image");
    expect(svg).toContain("https://example.com/stripe.png");
  });

  it("renders ValidationChecklist with check, cross, and pending states and respects hidden items", () => {
    const cue = makeCue(
      "ValidationChecklist",
      {
        title: "Server Validation",
        status: "Verified",
        items: [
          { text: "Auth Token", state: "check" },
          { text: "File Size", state: "cross" },
          { text: "Virus Scan", state: "pending" },
        ],
      },
      { "item-1": { hidden: true } },
    );
    const svg = renderSceneGraphicSvg(cue, defaultTheme, PORTRAIT);
    expect(svg).not.toBeNull();
    expect(svg).toContain("SERVER VALIDATION");
    expect(svg).toContain("Auth Token");
    expect(svg).not.toContain("File Size");
    expect(svg).toContain("Virus Scan");
  });

  it("renders UploadProgress with animated percentage and status", () => {
    const cue = makeCue("UploadProgress", {
      title: "Direct Upload",
      subtitle: "PUT → S3",
      percent: 100,
      status: "200 OK",
    });
    const svg = renderSceneGraphicSvg(cue, defaultTheme, PORTRAIT, 1);
    expect(svg).not.toBeNull();
    expect(svg).toContain("Direct Upload");
    expect(svg).toContain("100%");
    expect(svg).toContain("200 OK");
  });

  it("renders CodeCard, KeyShortcut, and SplitCompare", () => {
    const codeSvg = renderSceneGraphicSvg(
      makeCue("CodeCard", {
        title: "upload.ts",
        language: "ts",
        lines: [
          { text: "- const old = 1;", kind: "removed" },
          { text: "+ const next = 2;", kind: "added" },
        ],
      }),
      defaultTheme,
      PORTRAIT,
    );
    expect(codeSvg).toContain("upload.ts");
    expect(codeSvg).toContain("const next = 2;");

    const keySvg = renderSceneGraphicSvg(
      makeCue("KeyShortcut", {
        keys: ["⌘", "K"],
        label: "Command Palette",
        subtitle: "Quick open",
      }),
      defaultTheme,
      PORTRAIT,
    );
    expect(keySvg).toContain("Command Palette");
    expect(keySvg).toContain("⌘");

    const splitSvg = renderSceneGraphicSvg(
      makeCue("SplitCompare", {
        title: "Migration",
        leftTitle: "Before",
        rightTitle: "After",
        leftItems: ["Slow proxy"],
        rightItems: ["Direct PUT"],
      }),
      defaultTheme,
      PORTRAIT,
    );
    expect(splitSvg).toContain("BEFORE");
    expect(splitSvg).toContain("AFTER");
    expect(splitSvg).toContain("Direct PUT");
  });

  it("renders AnnotationSpotlight with spotlight cutout and label", () => {
    const cue = makeCue("AnnotationSpotlight", {
      variant: "box",
      label: "Click Deploy",
      targetX: 50,
      targetY: 50,
      targetW: 44,
      targetH: 24,
      dimBackground: true,
    });
    const out = renderSceneGraphicSvg(cue, defaultTheme, PORTRAIT);
    expect(out).not.toBeNull();
    expect(out).toContain("Click Deploy");
    expect(out).toContain("spot-mask");
  });

  it("renders MetricChart with title, counter, and bars", () => {
    const cue = makeCue("MetricChart", {
      title: "Active Users",
      chartType: "bar",
      counterTarget: 12400,
      counterSuffix: "+",
      data: [
        { label: "W1", value: 3000 },
        { label: "W2", value: 12400 },
      ],
    });
    const out = renderSceneGraphicSvg(cue, defaultTheme, PORTRAIT);
    expect(out).not.toBeNull();
    expect(out).toContain("ACTIVE USERS");
    expect(out).toContain("12,400+");
  });
});
