import { z } from "zod/v4";
import {
  CaptionChoreographySchema,
  LayoutSchema,
  SCENE_REGISTRY,
  SceneComponentIdSchema,
  SceneSchema,
  type CaptionChoreography,
  type Layout,
  type Scene,
  type SceneComponentId,
} from "@ossclip/core";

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
      "Schema for hand-authored scenes.json (Scene[]) passed to --scenes. Anchor scenes to transcript word indices (startWord..endWord) and pick a valid component + layout.",
    layouts: LayoutSchema.options,
    sceneArraySchema: toJsonSchemaRecord(z.array(SceneSchema)),
    components,
    example,
  };
}

function formatScenesSchemaText(doc: ScenesSchemaDoc): string {
  const lines: string[] = [
    `# ossclip schema: ${doc.topic}`,
    "",
    doc.description,
    "",
    `Valid layouts: ${doc.layouts.join(", ")}`,
    "",
    "Top-level Scene[] item fields:",
    "  - id: string (unique scene id, e.g. \"scene-1\")",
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
    keyFormat: 'captionKeyFor(word.start): "w" + Math.round(srcStartSec * 1000) (e.g. 1.25s -> "w1250")',
    roles: ["hook", "body", "impact"],
    schema: toJsonSchemaRecord(CaptionChoreographySchema),
    example,
  };
}

function formatCaptionChoreographySchemaText(doc: CaptionChoreographySchemaDoc): string {
  return [
    `# ossclip schema: ${doc.topic}`,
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

export function runSchemaCommand(topic: string, opts?: { json?: boolean }): void {
  const normalized = topic.trim().toLowerCase();
  if (normalized === "scenes") {
    const doc = buildScenesSchemaDoc();
    const output = opts?.json ? JSON.stringify(doc, null, 2) : formatScenesSchemaText(doc);
    process.stdout.write(`${output}\n`);
    return;
  }
  if (normalized === "caption-choreography" || normalized === "choreography") {
    const doc = buildCaptionChoreographySchemaDoc();
    const output = opts?.json
      ? JSON.stringify(doc, null, 2)
      : formatCaptionChoreographySchemaText(doc);
    process.stdout.write(`${output}\n`);
    return;
  }
  throw new Error(
    `Unknown schema topic "${topic}". Supported topics: scenes, caption-choreography`,
  );
}
