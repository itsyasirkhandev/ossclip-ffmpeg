import { z } from "zod/v4";
import {
  CAPTION_THEME_IDS,
  CaptionChoreographySchema,
  LayoutSchema,
  ProductionSfxSchema,
  SCENE_REGISTRY,
  SceneComponentIdSchema,
  SceneSchema,
  ScreenPlanSchema,
  ThemeSchema,
  defaultTheme,
  type CaptionChoreography,
  loadSfxLibrary,
  type Layout,
  type ProductionSfx,
  type Scene,
  type SceneComponentId,
  type ScreenPlan,
} from "@clipyk/core";

export interface ComponentSchemaEntry {
  defaultLayout: Layout;
  altLayouts: Layout[];
  whenToUse: string;
  defaultProps: Record<string, unknown>;
  propsSchema: Record<string, unknown>;
}

export interface ScenesSchemaDoc {
  topic: "scenes";
  description: string;
  layouts: readonly Layout[];
  sceneArraySchema: Record<string, unknown>;
  components: Record<SceneComponentId, ComponentSchemaEntry>;
  example: Scene[];
}

function toJsonSchemaRecord(schema: z.ZodTypeAny): Record<string, unknown> {
  return z.toJSONSchema(schema);
}

function componentEntry(id: SceneComponentId): ComponentSchemaEntry {
  const meta = SCENE_REGISTRY[id];
  return {
    defaultLayout: meta.defaultLayout,
    altLayouts: [...meta.altLayouts],
    whenToUse: meta.whenToUse,
    defaultProps: meta.defaultProps,
    propsSchema: toJsonSchemaRecord(meta.propsSchema),
  };
}

export function buildScenesSchemaDoc(): ScenesSchemaDoc {
  const components: Record<SceneComponentId, ComponentSchemaEntry> = {
    TitleCard: componentEntry("TitleCard"),
    StatCard: componentEntry("StatCard"),
    RuleCard: componentEntry("RuleCard"),
    StrikethroughReveal: componentEntry("StrikethroughReveal"),
    FlowDiagram: componentEntry("FlowDiagram"),
    TerminalMock: componentEntry("TerminalMock"),
    ChatMock: componentEntry("ChatMock"),
    ScreenshotFrame: componentEntry("ScreenshotFrame"),
    BulletList: componentEntry("BulletList"),
    IsometricDiagram: componentEntry("IsometricDiagram"),
    TechBadge: componentEntry("TechBadge"),
    ValidationChecklist: componentEntry("ValidationChecklist"),
    UploadProgress: componentEntry("UploadProgress"),
    CodeCard: componentEntry("CodeCard"),
    KeyShortcut: componentEntry("KeyShortcut"),
    SplitCompare: componentEntry("SplitCompare"),
    AnnotationSpotlight: componentEntry("AnnotationSpotlight"),
    MetricChart: componentEntry("MetricChart"),
    SocialPostCard: componentEntry("SocialPostCard"),
    BrowserDocCard: componentEntry("BrowserDocCard"),
    RadialGauge: componentEntry("RadialGauge"),
    PodiumCompare: componentEntry("PodiumCompare"),
    IdeWalkthrough: componentEntry("IdeWalkthrough"),
    LinkedVideoCard: componentEntry("LinkedVideoCard"),
    KineticHeadline: componentEntry("KineticHeadline"),
    FeatureMatrix: componentEntry("FeatureMatrix"),
  };

  const example: Scene[] = z.array(SceneSchema).parse([
    {
      id: "scene-1",
      anchor: { startWord: 0, endWord: 8 },
      layout: SCENE_REGISTRY.TitleCard.defaultLayout,
      component: "TitleCard",
      props: { title: "SHIP FASTER", emphasis: "10x" },
    },
  ]);

  return {
    topic: "scenes",
    description:
      "Schema for hand-authored scenes.json (Scene[]) passed to --scenes. Anchor scenes to transcript word indices (startWord..endWord) and pick a valid component + layout. COPY ANTI-SLOP RULE: mirror the speaker's exact words and numbers; omit optional sub/taglines unless they add a concrete fact spoken in the take; resolve every grounding warning before final render.",
    layouts: LayoutSchema.options,
    sceneArraySchema: toJsonSchemaRecord(z.array(SceneSchema)),
    components,
    example,
  };
}

function formatScenesSchemaText(doc: ScenesSchemaDoc): string {
  const lines: string[] = [
    `# clipyk schema: ${doc.topic}`,
    "",
    doc.description,
    "",
    `Valid layouts: ${doc.layouts.join(", ")}`,
    "",
    "Top-level Scene[] item fields:",
    '  - id: string (unique scene id, e.g. "scene-1")',
    "  - anchor: { startWord: number, endWord: number } (0-based transcript word indices)",
    "  - layout: one of the valid layouts above",
    "  - component: one of the 9 component names below",
    "  - props: object matching the component's props schema",
    "  - overrides?: object (optional user overrides, defaults to {})",
    "  - rationale?: string (optional note)",
    "",
    "Components:",
  ];

  for (const id of SceneComponentIdSchema.options) {
    const comp = doc.components[id];
    const alts = comp.altLayouts.length > 0 ? comp.altLayouts.join(", ") : "none";
    const propsJson = JSON.stringify(comp.propsSchema);
    lines.push(
      `  ${id}`,
      `    defaultLayout: ${comp.defaultLayout} | altLayouts: ${alts}`,
      `    whenToUse: ${comp.whenToUse}`,
      `    propsSchema: ${propsJson}`,
    );
  }

  lines.push("", "Example scenes.json:", JSON.stringify(doc.example, null, 2));
  return lines.join("\n");
}

export interface CaptionChoreographySchemaDoc {
  topic: "caption-choreography";
  description: string;
  keyFormat: string;
  roles: readonly ["hook", "body", "impact"];
  schema: Record<string, unknown>;
  example: CaptionChoreography;
}

export function buildCaptionChoreographySchemaDoc(): CaptionChoreographySchemaDoc {
  const example: CaptionChoreography = CaptionChoreographySchema.parse({
    phrases: [
      { startSrcSec: 0.12, endSrcSec: 1.48, role: "hook" },
      { startSrcSec: 1.55, endSrcSec: 3.9, role: "body" },
      { startSrcSec: 4.0, endSrcSec: 5.1, role: "impact" },
    ],
    words: {
      w120: { emphasisScale: 1.25 },
      w4000: { emphasisScale: 1.35 },
    },
  });
  return {
    topic: "caption-choreography",
    description:
      "Schema for hand-authored caption-choreography.json passed to --caption-choreography. " +
      "Groups kept transcript words into semantic phrases (hook | body | impact) and emphasizes key words.",
    keyFormat:
      'captionKeyFor(word.start): "w" + Math.round(srcStartSec * 1000) (e.g. 1.25s -> "w1250")',
    roles: ["hook", "body", "impact"],
    schema: toJsonSchemaRecord(CaptionChoreographySchema),
    example,
  };
}

function formatCaptionChoreographySchemaText(doc: CaptionChoreographySchemaDoc): string {
  return [
    `# clipyk schema: ${doc.topic}`,
    "",
    doc.description,
    "",
    `Word key format: ${doc.keyFormat}`,
    `Phrase roles: ${doc.roles.join(" | ")}`,
    "Emphasis scale: 1.0 .. 1.4 (omit when 1.0)",
    "",
    "Example caption-choreography.json:",
    JSON.stringify(doc.example, null, 2),
  ].join("\n");
}

export interface SfxPlanSchemaDoc {
  topic: "sfx-plan";
  description: string;
  levels: readonly ["subtle", "normal", "meme"];
  schema: Record<string, unknown>;
  availableSounds: Array<{
    id: string;
    whenToUse: string;
    tags: string[];
    packName: string;
  }>;
  example: ProductionSfx;
}

export function buildSfxPlanSchemaDoc(): SfxPlanSchemaDoc {
  const lib = loadSfxLibrary({ includeBundled: true });
  const availableSounds = lib.sounds.map((sound) => ({
    id: sound.id,
    whenToUse: sound.whenToUse,
    tags: sound.tags,
    packName: sound.packName,
  }));
  const firstSoundId = availableSounds[0]?.id ?? "whoosh";
  const example: ProductionSfx = ProductionSfxSchema.parse({
    level: "normal",
    placements: [
      {
        soundId: firstSoundId,
        word: 0,
        sceneId: "scene-1",
        gain: 1,
        rationale: "Accent opening title entrance",
      },
    ],
  });
  return {
    topic: "sfx-plan",
    description:
      "Schema for hand-authored sfx-plan.json passed to --sfx-plan. " +
      "Places sound effects from the bundled/user SFX library onto repaired transcript word indices or scene entrances.",
    levels: ["subtle", "normal", "meme"],
    schema: toJsonSchemaRecord(ProductionSfxSchema),
    availableSounds,
    example,
  };
}

function formatSfxPlanSchemaText(doc: SfxPlanSchemaDoc): string {
  const lines: string[] = [
    `# clipyk schema: ${doc.topic}`,
    "",
    doc.description,
    "",
    `Levels: ${doc.levels.join(" | ")}`,
    "",
    "Available sounds:",
    ...doc.availableSounds.map(
      (sound) =>
        `  - ${sound.id} (${sound.packName}${sound.tags.length > 0 ? `, tags: ${sound.tags.join(", ")}` : ""}): ${sound.whenToUse}`,
    ),
    "",
    "Example sfx-plan.json:",
    JSON.stringify(doc.example, null, 2),
  ];
  return lines.join("\n");
}

export interface ScreenPlanSchemaDoc {
  topic: "screen-plan";
  description: string;
  schema: Record<string, unknown>;
  example: ScreenPlan;
}

export function buildScreenPlanSchemaDoc(): ScreenPlanSchemaDoc {
  const example: ScreenPlan = ScreenPlanSchema.parse({
    focus: [
      {
        id: "zoom-terminal",
        srcStart: 2.5,
        srcEnd: 7.5,
        rect: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 },
        kind: "zoom+highlight",
        zoomScale: 1.6,
        highlightStyle: "spotlight",
      },
    ],
    redactions: [],
  });
  return {
    topic: "screen-plan",
    description:
      "Schema for hand-authored screen-plan.json passed to --screen-plan. " +
      "Defines timed screen-recording zooms, spotlights/box highlights, and PII/secret redactions. " +
      "rect {x,y,w,h} is normalized 0..1 in source coordinates; anchor [srcStart,srcEnd] to stationary UI windows " +
      '(after scrolls settle, before transitions) using highlightStyle: "box" for click targets.',
    schema: toJsonSchemaRecord(ScreenPlanSchema),
    example,
  };
}

function formatScreenPlanSchemaText(doc: ScreenPlanSchemaDoc): string {
  return [
    `# clipyk schema: ${doc.topic}`,
    "",
    doc.description,
    "",
    "Example screen-plan.json:",
    JSON.stringify(doc.example, null, 2),
  ].join("\n");
}

function formatSchemaTopic<T>(doc: T, formatText: (d: T) => string, json: boolean): string {
  return json ? JSON.stringify(doc, null, 2) : formatText(doc);
}

function buildThemeSchemaDoc() {
  return {
    topic: "theme" as const,
    description:
      "Theme color/typography configuration. Override quickly from CLI via --accent <hex|name> and --accent2 <hex|name> " +
      "(e.g. --accent purple or --accent #A855F7), or persistently via ~/.clipyk/config.json `theme` or <workdir>/overrides.json `theme`.",
    cliFlags: ["--accent <hex|name>", "--accent2 <hex|name>"],
    defaults: defaultTheme,
    schema: toJsonSchemaRecord(ThemeSchema),
    example: { accent: "#A855F7" },
  };
}

function buildCaptionThemesSchemaDoc() {
  const presets = [
    {
      id: "default",
      revealMode: "full-line",
      usesThemeAccent: true,
      notes: "Full line displayed with bold stroke and active-word accent highlight.",
    },
    {
      id: "founder",
      revealMode: "word-by-word",
      usesThemeAccent: true,
      notes:
        "Clean editorial line with rounded pill highlight behind the active word using theme.accent.",
    },
    {
      id: "punch",
      revealMode: "word-by-word",
      usesThemeAccent: true,
      notes: "High-energy bold pop captions using theme.accent for active word emphasis.",
    },
    {
      id: "boxed",
      revealMode: "full-line",
      usesThemeAccent: false,
      notes: "High-contrast dark pill backing behind the caption line.",
    },
    {
      id: "minimal",
      revealMode: "full-line",
      usesThemeAccent: false,
      notes: "Subtle clean captions with dimmed inactive words.",
    },
    {
      id: "creator",
      revealMode: "word-build",
      usesThemeAccent: true,
      notes:
        "Builds words in as spoken. Colors ONLY emphasized words (from caption-choreography.json emphasisScale > 1) using theme.accent with soft glow.",
    },
  ];
  return {
    topic: "caption-themes" as const,
    description:
      "Available --caption-theme presets and how they interact with --accent (theme.accent) and --caption-choreography.",
    presetIds: CAPTION_THEME_IDS,
    presets,
    exampleCli:
      "clipyk produce input.mp4 --caption-theme creator --accent purple --caption-choreography caption-choreography.json",
  };
}

function buildCutsSchemaDoc() {
  return {
    topic: "cuts" as const,
    description:
      "Shape for hand-authored cuts.json passed to --cuts. Keep spans or veto candidate cuts using source-clock seconds.",
    example: [
      { startSec: 0.0, endSec: 0.35, reason: "silence" },
      { startSec: 12.4, endSec: 13.1, reason: "pause" },
    ],
  };
}

function buildChaptersSchemaDoc() {
  return {
    topic: "chapters" as const,
    description:
      "Shape for hand-authored chapters.json passed to --chapters for YouTube/chapter markers on output-clock seconds.",
    example: [
      { title: "Intro", startSec: 0 },
      { title: "Core idea", startSec: 14 },
    ],
  };
}

function buildTranscribeSchemaDoc() {
  return {
    topic: "transcribe" as const,
    description:
      "Output JSON shape returned by `clipyk transcribe <input> --json` (and `ve transcribe <input> --groq --json`). " +
      "Note: word objects use `i` (index) and `text` (NOT `index`/`word`).",
    fields: {
      workdir: "string — hidden .clipyk/<name>-<hash> working directory",
      sourceDurationSec: "number — input duration in seconds",
      wordCount: "number — total words",
      words: "Array<{ i: number, text: string, start: number, end: number }>",
      cutCandidates:
        "Array<{ index: number, startSec: number, endSec: number, durationSec: number, reason: string, confidence: number }>",
    },
    example: {
      workdir: "/path/to/.clipyk/video-abc12345",
      sourceDurationSec: 42.5,
      wordCount: 2,
      words: [
        { i: 0, text: "Hello", start: 0.16, end: 0.48 },
        { i: 1, text: "world.", start: 0.48, end: 0.92 },
      ],
      cutCandidates: [],
    },
  };
}

function buildAllSchemasDoc() {
  return {
    topic: "all" as const,
    description: "Combined agent authoring reference for clipyk / ve --no-llm workflows.",
    scenes: buildScenesSchemaDoc(),
    captionChoreography: buildCaptionChoreographySchemaDoc(),
    captionThemes: buildCaptionThemesSchemaDoc(),
    theme: buildThemeSchemaDoc(),
    sfxPlan: buildSfxPlanSchemaDoc(),
    screenPlan: buildScreenPlanSchemaDoc(),
    cuts: buildCutsSchemaDoc(),
    chapters: buildChaptersSchemaDoc(),
    transcribe: buildTranscribeSchemaDoc(),
  };
}

function formatJsonSummary(doc: { topic: string; description: string }): string {
  return [
    `# clipyk schema: ${doc.topic}`,
    "",
    doc.description,
    "",
    JSON.stringify(doc, null, 2),
  ].join("\n");
}

const SCHEMA_HANDLERS: Record<string, (json: boolean) => string> = {
  scenes: (json) => formatSchemaTopic(buildScenesSchemaDoc(), formatScenesSchemaText, json),
  "caption-choreography": (json) =>
    formatSchemaTopic(
      buildCaptionChoreographySchemaDoc(),
      formatCaptionChoreographySchemaText,
      json,
    ),
  choreography: (json) =>
    formatSchemaTopic(
      buildCaptionChoreographySchemaDoc(),
      formatCaptionChoreographySchemaText,
      json,
    ),
  "sfx-plan": (json) => formatSchemaTopic(buildSfxPlanSchemaDoc(), formatSfxPlanSchemaText, json),
  sfx: (json) => formatSchemaTopic(buildSfxPlanSchemaDoc(), formatSfxPlanSchemaText, json),
  "screen-plan": (json) =>
    formatSchemaTopic(buildScreenPlanSchemaDoc(), formatScreenPlanSchemaText, json),
  screen: (json) => formatSchemaTopic(buildScreenPlanSchemaDoc(), formatScreenPlanSchemaText, json),
  theme: (json) => formatSchemaTopic(buildThemeSchemaDoc(), formatJsonSummary, json),
  "caption-themes": (json) =>
    formatSchemaTopic(buildCaptionThemesSchemaDoc(), formatJsonSummary, json),
  cuts: (json) => formatSchemaTopic(buildCutsSchemaDoc(), formatJsonSummary, json),
  chapters: (json) => formatSchemaTopic(buildChaptersSchemaDoc(), formatJsonSummary, json),
  transcribe: (json) => formatSchemaTopic(buildTranscribeSchemaDoc(), formatJsonSummary, json),
  all: (json) => formatSchemaTopic(buildAllSchemasDoc(), formatJsonSummary, json),
};

export function runSchemaCommand(topic: string, opts?: { json?: boolean }): void {
  const handler = SCHEMA_HANDLERS[topic.trim().toLowerCase()];
  if (!handler) {
    throw new Error(
      `Unknown schema topic "${topic}". Supported topics: scenes, caption-choreography, caption-themes, theme, sfx-plan, screen-plan, cuts, chapters, transcribe, all`,
    );
  }
  process.stdout.write(`${handler(opts?.json === true)}\n`);
}
