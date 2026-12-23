import { describe, expect, it } from "vite-plus/test";
import { SCENE_REGISTRY, SceneComponentIdSchema, type SceneComponentId } from "@clipyk/core";
import {
  MAX_SCALE,
  bulletMetrics,
  chatMetrics,
  estimateHeightPx,
  estimateMinWidthPx,
  fitScale,
  isSelfFitting,
  revealMetrics,
  revealRows,
} from "../src/fit";
import { layoutSlots } from "../src/stage";

const FRAME_W = 1080;
const FRAME_H = 1920;

function slotOf(component: SceneComponentId) {
  const layout = SCENE_REGISTRY[component].defaultLayout;
  const g = layoutSlots(layout).graphic!;
  return { widthPx: g.w * FRAME_W, heightPx: g.h * FRAME_H };
}

/** Did non-reflowing content, rather than the fill target, decide the scale? */
function isWidthCapped(
  component: SceneComponentId,
  props: Record<string, unknown>,
  scale: number,
): boolean {
  const minWidth = estimateMinWidthPx(component, props);
  if (minWidth <= 0) return false;
  return Math.abs(minWidth * scale - slotOf(component).widthPx) < 1;
}

/** Rendered height after the stage's fill scale. */
function fittedHeight(component: SceneComponentId, props: Record<string, unknown>) {
  const slot = slotOf(component);
  const k = fitScale(component, props, slot);
  return {
    height: estimateHeightPx(component, props, slot.widthPx / k, slot.heightPx / k) * k,
    slotH: slot.heightPx,
    scale: k,
  };
}

/** Sparse content — the §23 complaint: a thin strip in a sea of black. */
const SPARSE: Record<SceneComponentId, Record<string, unknown>> = {
  TitleCard: { title: "SHIP IT" },
  StatCard: { label: "CHURN", value: "861%" },
  RuleCard: { kicker: "RULE", text: "SHOW, THEN TELL" },
  StrikethroughReveal: { lines: [{ text: "MORE WORDS", struck: true }] },
  FlowDiagram: { nodes: ["LOOP", "BUILD", "VERIFY"] },
  IsometricDiagram: {
    title: "Architecture",
    nodes: [
      { id: "a", label: "Client", kind: "laptop", x: 0, y: 0 },
      { id: "b", label: "API", kind: "server", x: 1.5, y: 0 },
    ],
    edges: [{ from: "a", to: "b" }],
  },
  TerminalMock: { windows: [{ title: "clipyk", lines: ["$ run"] }] },
  ChatMock: { messages: [{ from: "user", text: "can it cut my ums?" }] },
  ScreenshotFrame: { label: "REVIEW" },
  BulletList: { items: ["AI HARNESS", "CONTEXT ENGINEERING"] },
  TechBadge: { title: "Next.js", icon: "nextjs", tone: "accent" },
  ValidationChecklist: {
    title: "Server Validation",
    items: [{ text: "Auth Token", state: "check" }],
  },
  UploadProgress: { title: "Direct Upload", percent: 100 },
  CodeCard: { lines: [{ text: "const ok = true;", kind: "added" }] },
  KeyShortcut: { keys: ["⌘", "K"], label: "Command Palette" },
  SplitCompare: {
    leftTitle: "Before",
    rightTitle: "After",
    leftItems: ["Slow"],
    rightItems: ["Fast"],
  },
  AnnotationSpotlight: {
    variant: "box",
    label: "KEY AREA",
  },
  MetricChart: {
    title: "GROWTH",
    data: [
      { label: "Q1", value: 10 },
      { label: "Q2", value: 25 },
    ],
  },
  SocialPostCard: {
    author: "Anthropic",
    handle: "@AnthropicAI",
    body: "Opus 5.6 is live with 2x limits.",
  },
  BrowserDocCard: {
    url: "nodejs.org/security",
    title: "CVE-2026-143945",
    body: "Update Node.js to 26.15.1 immediately.",
  },
  RadialGauge: {
    title: "HYPE METER",
    value: 52,
    verdict: "MID",
  },
  PodiumCompare: {
    title: "RANKING",
    items: [
      { name: "Model A", rank: 1, metric: "92%" },
      { name: "Model B", rank: 2, metric: "88%" },
    ],
  },
  IdeWalkthrough: {
    tabs: ["server.js"],
    lines: [{ text: "app.post('/user', handler);" }],
  },
  LinkedVideoCard: {
    title: "Full Breakdown",
    duration: "20:00",
    cta: "WATCH HERE",
  },
  KineticHeadline: {
    eyebrow: "STOP BEING A",
    title: "MEAT PROXY",
  },
  FeatureMatrix: {
    title: "MODALITIES",
    columns: ["A", "B"],
    rows: [{ label: "Text", cells: ["check", "cross"] }],
  },
};

/** Schema maxima — the cases that silently overflowed the safe area. */
const DENSE: Record<SceneComponentId, Record<string, unknown>> = {
  TitleCard: {
    eyebrow: "TWENTY EIGHT CHARACTERS OKAY",
    title: "A FORTY EIGHT CHARACTER TITLE THAT RUNS LONG!!",
    emphasis: "861%",
    sub: "A SIXTY FOUR CHARACTER SUBTITLE THAT ALSO RUNS ON AND ON HERE",
  },
  StatCard: {
    label: "TWENTY EIGHT CHARS LABEL OKA",
    value: "+1000000%",
    caption: "A FORTY CHARACTER CAPTION RIGHT HERE OK!",
  },
  RuleCard: {
    kicker: "TWENTY FOUR CHARS RULE!!",
    text: "A FORTY CHARACTER RULE LINE RIGHT HERE OK",
    struck: "A FORTY CHARACTER STRUCK LINE RIGHT HERE!",
  },
  StrikethroughReveal: {
    lines: Array.from({ length: 4 }, () => ({
      text: "THIRTY TWO CHARACTERS OF COPY!!!",
      struck: true,
    })),
  },
  FlowDiagram: { nodes: Array.from({ length: 5 }, () => "SIXTEEN CHARS AB") },
  IsometricDiagram: {
    title: "Architecture Overview",
    nodes: [
      { id: "a", label: "Client", kind: "laptop", x: 0, y: 0 },
      { id: "b", label: "API", kind: "server", x: 1.5, y: 0 },
    ],
    edges: [{ from: "a", to: "b" }],
  },
  TerminalMock: {
    windows: Array.from({ length: 5 }, (_, i) => ({
      title: `window-${i}`,
      lines: Array.from({ length: 6 }, () => "a forty character terminal line here okay"),
    })),
    fanOut: "OUTPUT ×5",
  },
  ChatMock: {
    messages: Array.from({ length: 4 }, () => ({
      from: "user" as const,
      text: "a sixty character chat message that wraps across some lines!",
    })),
  },
  ScreenshotFrame: { src: "shot.png", label: "A THIRTY TWO CHARACTER LABEL OK!" },
  BulletList: {
    title: "TWENTY EIGHT CHARACTERS OKAY",
    items: Array.from({ length: 5 }, () => "THIRTY SIX CHARACTERS OF BULLET COPY"),
  },
  TechBadge: {
    title: "TWENTY EIGHT CHARACTERS OKAY",
    subtitle: "THIRTY SIX CHARACTERS SUBTITLE HERE!",
    icon: "convex",
    tone: "success",
  },
  ValidationChecklist: {
    title: "TWENTY EIGHT CHARACTERS OKAY",
    status: "EIGHTEEN CHARS OK!",
    items: Array.from({ length: 5 }, () => ({
      text: "THIRTY TWO CHARACTERS OF COPY!!!",
      state: "check",
    })),
  },
  UploadProgress: {
    title: "TWENTY EIGHT CHARACTERS OKAY",
    subtitle: "THIRTY SIX CHARACTERS SUBTITLE HERE!",
    percent: 100,
    status: "TWENTY CHARS STATUS!",
  },
  CodeCard: {
    title: "THIRTY TWO CHARS FILENAME OKAY!!",
    language: "typescript",
    lines: Array.from({ length: 6 }, () => ({
      text: "const uploadUrl = await generateUploadUrl();",
      kind: "added",
    })),
  },
  KeyShortcut: {
    keys: ["Ctrl", "Shift", "Alt", "K"],
    label: "TWENTY EIGHT CHARACTERS OKAY",
    subtitle: "THIRTY SIX CHARACTERS SUBTITLE HERE!",
  },
  SplitCompare: {
    title: "THIRTY TWO CHARS TITLE OKAY!!!!",
    leftTitle: "TWENTY CHARS LEFT!!",
    rightTitle: "TWENTY CHARS RIGHT!",
    leftItems: Array.from({ length: 4 }, () => "TWENTY EIGHT CHARACTERS OKAY"),
    rightItems: Array.from({ length: 4 }, () => "TWENTY EIGHT CHARACTERS OKAY"),
  },
  AnnotationSpotlight: {
    variant: "arrow",
    label: "THIRTY SIX CHARACTERS OF SPOTLIGHT!!",
    targetX: 50,
    targetY: 50,
    targetW: 44,
    targetH: 24,
  },
  MetricChart: {
    title: "THIRTY TWO CHARS CHART TITLE!!!!",
    chartType: "bar",
    counterTarget: 12400,
    counterPrefix: "$",
    counterSuffix: "+",
    data: Array.from({ length: 8 }, (_, i) => ({
      label: `METRIC-${i + 1}`,
      value: (i + 1) * 100,
    })),
  },
  SocialPostCard: {
    author: "Matthew Prince (Cloudflare CEO)",
    handle: "@eastdakota",
    verified: true,
    body: "Post-quantum cryptography migration deadline moved forward across all major browsers and cloud infrastructure.",
    highlightPhrase: "Post-quantum cryptography",
    date: "Dec 3, 2026",
    likes: "18.4K",
    reposts: "6.2K",
  },
  BrowserDocCard: {
    url: "nodejs.org/en/blog/vulnerability/december-2026-security-releases",
    badge: "CRITICAL CVSS 9.7",
    title: "Node.js 26.15.1 Security Release Advisory",
    body: "A remote code execution vulnerability in V8 JSON.parse affects all active release lines.",
    highlightLines: ["Update immediately", "CVSS 9.7"],
  },
  RadialGauge: {
    title: "GPT 6.3 ASTRA HYPE METER",
    value: 48,
    leftLabel: "CALM",
    rightLabel: "AGI",
    verdict: "SAME TIER",
    caption: "Matches Gemini 4 Neon & Opus 5.5",
  },
  PodiumCompare: {
    title: "$200/MO AI SUBSCRIPTION SHOWDOWN",
    mode: "columns",
    items: [
      { name: "ChatGPT Pro", rank: 1, metric: "$200", sublabel: "GPT 6.3", highlighted: false },
      { name: "Claude Max", rank: 2, metric: "$200", sublabel: "Opus 5.5", highlighted: false },
      {
        name: "Google AI Ultra",
        rank: 3,
        metric: "$200",
        sublabel: "Best Value",
        highlighted: true,
      },
    ],
  },
  IdeWalkthrough: {
    tabs: ["server.js", "package.json", "routes.ts"],
    activeTab: 0,
    lines: Array.from({ length: 8 }, (_, i) => ({
      num: i + 1,
      text: "const payload = JSON.parse(req.body.data);",
      kind: i === 3 ? "highlight" : "plain",
    })),
    calloutTitle: "V8 Heap Overflow",
    calloutSub: "Triggered on untrusted JSON",
  },
  LinkedVideoCard: {
    eyebrow: "FULL DEEP DIVE",
    title: "Why Opus 5.6 Changes Coding Benchmarks Forever",
    duration: "20:14",
    chapters: ["00:00 Intro", "04:12 Benchmarks", "12:30 Guardrails"],
    cta: "CLICK LINKED VIDEO",
  },
  KineticHeadline: {
    eyebrow: "STOP BEING THE",
    title: "MEAT PROXY",
    subtitle: "Let agents collaborate in shared channels",
    tone: "danger",
  },
  FeatureMatrix: {
    title: "GEMINI DECISIONS VS JEV",
    columns: ["Gemini API", "Jev"],
    rows: [
      { label: "Text", cells: ["check", "check"] },
      { label: "Images", cells: ["check", "cross"] },
      { label: "Audio", cells: ["check", "cross"] },
      { label: "PDF", cells: ["check", "cross"] },
      { label: "Video", cells: ["check", "cross"] },
    ],
    footer: "10,000 requests/day free tier",
  },
};

describe("fill contract (FINDINGS §23)", () => {
  it("no component overflows its slot, at sparse or schema-max content", () => {
    for (const id of SceneComponentIdSchema.options) {
      for (const [label, set] of [
        ["sparse", SPARSE],
        ["dense", DENSE],
      ] as const) {
        const { height, slotH } = fittedHeight(id, set[id]);
        expect(height, `${id} (${label}) overflows its slot`).toBeLessThanOrEqual(slotH + 1);
      }
    }
  });

  it("sparse content fills the slot, unless a ceiling legitimately stops it", () => {
    for (const id of SceneComponentIdSchema.options) {
      if (isSelfFitting(id)) continue; // width-bound; covered by their own tests
      const { height, slotH, scale } = fittedHeight(id, SPARSE[id]);
      const filled = height / slotH;
      const clamped = Math.abs(scale - MAX_SCALE) < 1e-6 || isWidthCapped(id, SPARSE[id], scale);
      expect(
        filled > 0.6 || clamped,
        `${id} fills only ${(filled * 100).toFixed(0)}% at scale ${scale.toFixed(2)}`,
      ).toBe(true);
    }
  });

  it("never scales non-reflowing content past the slot width", () => {
    for (const set of [SPARSE, DENSE]) {
      for (const id of ["TerminalMock", "StatCard", "RuleCard", "TitleCard"] as const) {
        const slot = slotOf(id);
        const k = fitScale(id, set[id], slot);
        const minWidth = estimateMinWidthPx(id, set[id]);
        expect(minWidth * k, `${id} overflows its slot horizontally`).toBeLessThanOrEqual(
          slot.widthPx + 1,
        );
      }
    }
  });
});

describe("BulletList metrics (R16 §67)", () => {
  const SLOT = { w: 831, h: 690 };

  it("the longest item fits one row at the solved font — bullets never wrap", () => {
    const items = ["AI HARNESS", "CONTEXT ENGINEERING", "PROMPT ENGINEERING"];
    const font = bulletMetrics(items, SLOT.w, SLOT.h);
    const longest = Math.max(...items.map((i) => i.length));
    expect((longest * 0.72 + 1.1) * font).toBeLessThanOrEqual(SLOT.w + 1);
    expect(font).toBeGreaterThanOrEqual(36);
  });
});

describe("StrikethroughReveal rows (FINDINGS §27)", () => {
  const SLOT_W = 0.77 * 1080;
  const SLOT_H = 0.36 * 1920;

  it("breaks at the arrow with the arrow LEADING the next row, never trailing", () => {
    const text = "A VERY LONG FIRST HALF → AN EQUALLY LONG SECOND HALF";
    const rows = revealRows(text, 30, 700);
    expect(rows.length).toBeGreaterThan(1);
    expect(rows[0]!.endsWith("→")).toBe(false);
    expect(rows[1]!.startsWith("→")).toBe(true);
  });

  it("every row fits the width it was measured against", () => {
    for (const text of ["SHORT", "PROMPT → OUTCOME", "MORE WORDS → MORE SIGNAL → LESS NOISE"]) {
      const font = revealMetrics([text], SLOT_W, SLOT_H);
      for (const row of revealRows(text, font, SLOT_W)) {
        expect(row.length * font * 0.72, `"${row}" overflows`).toBeLessThanOrEqual(SLOT_W + 1);
      }
    }
  });
});

describe("ChatMock bubbles (FINDINGS §28)", () => {
  describe("sized to read, not to fill (R11 Task 3.5)", () => {
    const SLOT = { widthPx: 0.77 * 1080, heightPx: 0.36 * 1920 };
    const MSG = "Which one didn't you know?";
    const perLine = (font: number, widthPx: number): number => {
      const textW = (widthPx - 80) * 0.82 - 2 * font * 0.85;
      return Math.floor(textW / (0.58 * font));
    };

    it("scene-11's message wraps to at most 2 lines and the bubble reads wide", () => {
      const font = chatMetrics([MSG], SLOT);
      const chars = perLine(font, SLOT.widthPx);
      expect(Math.ceil(MSG.length / chars)).toBeLessThanOrEqual(2);
      const lineChars = Math.min(MSG.length, chars);
      const bubbleWidth = font * (lineChars * 0.58 + 2 * 0.85);
      expect(bubbleWidth).toBeGreaterThan(SLOT.widthPx * 0.6);
    });
  });
});
