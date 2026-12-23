import { z } from "zod/v4";
import {
  IsometricCalloutSchema,
  IsometricEdgeSchema,
  IsometricNodeSchema,
} from "./isometric-diagram-schema";
import { type Layout, type SceneComponentId } from "./scene-schema";

/**
 * The scene library's contract, React-free so both the producer brain and the
 * render layer share one source of truth. Taste lives in the components; the
 * LLM only fills these props. Copy caps enforce the virality grammar
 * (short, numeric, high-contrast — BRAINSTORM §4.5).
 */

export const TitleCardProps = z.object({
  eyebrow: z.string().max(28).optional(),
  title: z
    .string()
    .min(1)
    .max(48)
    .describe("the claim WITHOUT the emphasis token — never repeat the emphasis here"),
  /** A huge emphasized token — a number or 1–2 punch words ("861%"). */
  emphasis: z
    .string()
    .max(16)
    .optional()
    .describe(
      "the number/punch token pulled OUT of the title (e.g. '861%') — not a duplicate of it",
    ),
  sub: z
    .string()
    .max(64)
    .optional()
    .describe(
      "Optional supporting fact spoken in the take; omit rather than inventing a generic tagline.",
    ),
});

export const StatCardProps = z.object({
  label: z.string().min(1).max(28),
  value: z.string().min(1).max(12),
  caption: z.string().max(40).optional(),
  /** Inverted emphasis block (light card on dark stage) for the punch stat. */
  inverted: z.boolean().default(false),
});

export const RuleCardProps = z.object({
  kicker: z.string().min(1).max(24),
  text: z.string().min(1).max(40),
  /** Rendered below, struck through — the rejected alternative. */
  struck: z.string().max(40).optional(),
});

export const StrikethroughRevealProps = z.object({
  lines: z
    .array(
      z.object({
        text: z.string().min(1).max(32),
        struck: z.boolean().default(false),
        /**
         * Verdict glyph before the line (R16 §66): `cross` renders ✗ in the
         * danger color, `check` ✓ in the success color — the wrong-vs-right
         * list variant. Defaults to none, so every existing production
         * renders byte-identically.
         */
        mark: z.enum(["none", "cross", "check"]).default("none"),
      }),
    )
    .min(1)
    .max(4),
});

/**
 * An enumeration (R16 §67): the speaker lists parallel things and each gets a
 * bullet row. Born from a real miss — "what you need is AI harness, context
 * engineering, prompt engineering" was bent into a title-plus-strike card
 * that struck a thing the speaker RECOMMENDED, because no component said
 * "list".
 */
export const BulletListProps = z.object({
  /** Small kicker above the list ("WHAT YOU NEED"). */
  title: z.string().max(28).optional(),
  items: z.array(z.string().min(1).max(36)).min(2).max(5),
});

export const FlowDiagramProps = z.object({
  nodes: z.array(z.string().min(1).max(16)).min(2).max(5),
  /** Emphasize the terminal node (white chip, like CHURN in the reference). */
  emphasizeLast: z.boolean().default(true),
});

export const TerminalMockProps = z.object({
  windows: z
    .array(
      z.object({
        title: z.string().max(24),
        lines: z.array(z.string().max(40)).min(1).max(6),
      }),
    )
    .min(1)
    .max(5),
  /** Fan-out label under the windows ("OUTPUT ×1"). */
  fanOut: z.string().max(20).optional(),
});

export const ChatMockProps = z.object({
  messages: z
    .array(
      z.object({
        from: z.enum(["user", "agent"]),
        text: z.string().min(1).max(60),
      }),
    )
    .min(1)
    .max(4),
  /**
   * The comment-CTA word the viewer is asked to type, plain and unformatted —
   * the render quotes and capitalizes it ('"AGENTS"'), because formatting never
   * lives in LLM output (FINDINGS §16). Setting it also collapses the scene to
   * that ONE bubble (FINDINGS §28b), so it is only correct when the ask really
   * is "comment <word>". A "reply with a number / which one" ask has no word to
   * type and must leave this unset — `rejectCtaKeyword` drops it if it slips
   * through, and the exchange in `messages` renders instead.
   */
  keyword: z
    .string()
    .max(16)
    .optional()
    .describe(
      "ONLY for a 'comment <word>' ask: the single distinctive word the viewer types, " +
        "plain and unformatted. Leave unset for any other CTA — especially " +
        "'reply with a number/which one', where there is no word to type. Never a " +
        "referential filler like 'number', 'answer', 'comment' or 'below'.",
    ),
});

export const ScreenshotFrameProps = z.object({
  /**
   * File name inside the render public dir; omitted → styled placeholder
   * frame. NEVER invent one (R22 §112): the producer reads the transcript
   * and a take that mentions a file will tempt it into naming that file,
   * which does not exist beside the video and used to kill the render.
   * `produce` strips any `src` it cannot find, so a guess costs a warning
   * rather than a failure — but the right output is no `src` at all.
   */
  src: z
    .string()
    .optional()
    .describe(
      "OMIT THIS unless the user supplied an actual image file beside the video — " +
        "never invent a filename from the transcript; without it the frame renders " +
        "as a styled placeholder, which is the intended look",
    ),
  label: z.string().max(32).optional(),
  kenBurns: z.boolean().default(true),
});

export const IsometricDiagramSceneProps = z.object({
  eyebrow: z.string().max(32).optional(),
  title: z.string().min(1).max(64),
  nodes: z.array(IsometricNodeSchema).min(1).max(24),
  edges: z.array(IsometricEdgeSchema).max(48).default([]),
  callouts: z.array(IsometricCalloutSchema).max(16).optional(),
  stepDurationSec: z.number().finite().positive().max(10).optional(),
});

export const TechBadgeProps = z.object({
  title: z.string().min(1).max(28),
  subtitle: z.string().max(36).optional(),
  icon: z
    .enum(["nextjs", "convex", "vercel", "cloud", "server", "database", "code", "sparkles", "none"])
    .default("sparkles"),
  tone: z.enum(["accent", "success", "danger", "neutral"]).default("accent"),
  logoUrl: z
    .string()
    .max(500)
    .optional()
    .describe(
      "Optional logo image/SVG: bare filename beside the input video (staged into side-images/), absolute path, data: URI, or /api/library/file URL.",
    ),
});

export const ValidationChecklistProps = z.object({
  title: z.string().min(1).max(28),
  status: z.string().max(18).optional(),
  items: z
    .array(
      z.object({
        text: z.string().min(1).max(32),
        state: z.enum(["check", "cross", "pending"]).default("check"),
      }),
    )
    .min(1)
    .max(5),
});

export const UploadProgressProps = z.object({
  title: z.string().min(1).max(28),
  subtitle: z.string().max(36).optional(),
  percent: z.number().min(0).max(100).default(100),
  status: z.string().max(20).optional(),
});

export const CodeCardProps = z.object({
  title: z.string().max(32).optional(),
  language: z.string().max(16).optional(),
  lines: z
    .array(
      z.object({
        text: z.string().min(1).max(48),
        kind: z.enum(["plain", "added", "removed", "highlight"]).default("plain"),
      }),
    )
    .min(1)
    .max(6),
});

export const KeyShortcutProps = z.object({
  keys: z.array(z.string().min(1).max(12)).min(1).max(4),
  label: z.string().min(1).max(28),
  subtitle: z.string().max(36).optional(),
});

export const SplitCompareProps = z.object({
  title: z.string().max(32).optional(),
  leftTitle: z.string().min(1).max(20),
  rightTitle: z.string().min(1).max(20),
  leftItems: z.array(z.string().min(1).max(28)).min(1).max(4),
  rightItems: z.array(z.string().min(1).max(28)).min(1).max(4),
});

export const AnnotationSpotlightProps = z.object({
  variant: z.enum(["box", "arrow", "underline"]).default("box"),
  label: z.string().max(36).optional(),
  targetX: z.number().min(5).max(95).default(50),
  targetY: z.number().min(5).max(95).default(50),
  targetW: z.number().min(10).max(90).default(44),
  targetH: z.number().min(8).max(80).default(24),
  dimBackground: z.boolean().default(true),
  color: z.string().max(24).optional(),
});

export const MetricChartProps = z.object({
  title: z.string().min(1).max(32),
  chartType: z.enum(["bar", "line"]).default("bar"),
  counterTarget: z.number().finite().min(0).max(1000000000).default(12400),
  counterPrefix: z.string().max(6).optional(),
  counterSuffix: z.string().max(6).optional(),
  data: z
    .array(
      z.object({
        label: z.string().min(1).max(12),
        value: z.number().finite().nonnegative(),
      }),
    )
    .min(2)
    .max(8),
});

export interface SceneComponentMeta {
  propsSchema: z.ZodTypeAny;
  defaultProps: Record<string, unknown>;
  defaultLayout: Layout;
  /**
   * Layouts a REPEAT of this component may use instead, so the same card
   * treatment twice in one video doesn't read as a template (FINDINGS §20).
   * Varying the layout is safe where swapping the component is not — layout
   * is presentation, while a component swap is an editorial judgement that
   * can demand props the beat has no material for (a StatCard needs a number).
   *
   * Invariant, property-tested: an alternate's graphic slot is never SHORTER
   * than the default's. Components size their type against their default slot
   * — FlowDiagram literally budgets against `graphic-only` — so moving one
   * into a smaller slot would re-open the overflow bug of §1/§12. Components
   * that already sit in the tallest slot therefore have no alternate.
   */
  altLayouts: Layout[];
  /** One-liner the producer prompt uses to pick components. */
  whenToUse: string;
}

export const SCENE_REGISTRY: Record<SceneComponentId, SceneComponentMeta> = {
  TitleCard: {
    propsSchema: TitleCardProps,
    defaultProps: { title: "TITLE" },
    defaultLayout: "pip-bubble",
    altLayouts: [],
    whenToUse:
      "The core claim or hook as big typography; use `emphasis` for a huge number or punch word.",
  },
  // Layout mix policy (FINDINGS §4): the speaker's face is the product.
  // Stat/Rule cards sit UNDER a big face (video-top, the reference's
  // signature frame); only TitleCard demotes it to a bubble, and only the
  // diagram/terminal mocks may take the frame alone — briefly.
  StatCard: {
    propsSchema: StatCardProps,
    defaultProps: { label: "METRIC", value: "+0%" },
    defaultLayout: "video-top",
    altLayouts: ["blurred-behind"],
    whenToUse: "One striking metric (value like '+242%', '×3', '5s'); punchline in `caption`.",
  },
  RuleCard: {
    propsSchema: RuleCardProps,
    defaultProps: { kicker: "RULE", text: "DO THE THING" },
    defaultLayout: "video-top",
    altLayouts: ["blurred-behind"],
    whenToUse:
      "A prescriptive takeaway ('CAPACITY RULE / CAP ACTIVE AGENTS'); `struck` shows the rejected alternative.",
  },
  StrikethroughReveal: {
    propsSchema: StrikethroughRevealProps,
    defaultProps: { lines: [{ text: "NOT THIS", struck: true }] },
    defaultLayout: "blurred-behind",
    altLayouts: ["graphic-only"],
    whenToUse:
      "Negation/contrast beat — big words over the blurred speaker. Strike EVERY line of the " +
      "phrase the speaker negates, not just its tail — a half-struck claim reads as a typo. " +
      'For wrong-vs-right lists, set mark: "cross"/"check" (✗/✓) per line instead.',
  },
  FlowDiagram: {
    propsSchema: FlowDiagramProps,
    defaultProps: { nodes: ["A", "B"] },
    defaultLayout: "graphic-only",
    altLayouts: [],
    whenToUse: "A causal chain or pipeline as chips with arrows (TEAM → AI AGENTS → CHURN).",
  },
  TerminalMock: {
    propsSchema: TerminalMockProps,
    defaultProps: { windows: [{ title: "terminal-01", lines: ["$ run"] }] },
    defaultLayout: "graphic-only",
    altLayouts: [],
    whenToUse: "Anything about running code/processes/agents — stylized terminal windows.",
  },
  ChatMock: {
    propsSchema: ChatMockProps,
    defaultProps: { messages: [{ from: "user", text: "hello" }] },
    defaultLayout: "blurred-behind",
    altLayouts: ["graphic-only"],
    whenToUse:
      "A quoted phrase or exchange as chat bubbles over the blurred speaker; for a comment-CTA beat, set `keyword` to the word viewers should type.",
  },
  ScreenshotFrame: {
    propsSchema: ScreenshotFrameProps,
    defaultProps: {},
    defaultLayout: "video-top",
    altLayouts: ["blurred-behind"],
    whenToUse: "Reference to a document/PR/review — a framed screenshot look with a label chip.",
  },
  BulletList: {
    propsSchema: BulletListProps,
    defaultProps: { items: ["FIRST", "SECOND"] },
    defaultLayout: "blurred-behind",
    altLayouts: ["graphic-only"],
    whenToUse:
      "An ENUMERATION — the speaker lists two or more parallel things " +
      "('what you need is X, Y, Z'). One bullet per item, optional kicker title. " +
      "Use this for lists instead of bending TitleCard or StrikethroughReveal around them.",
  },
  IsometricDiagram: {
    propsSchema: IsometricDiagramSceneProps,
    defaultProps: {
      title: "Architecture",
      nodes: [
        { id: "client", label: "Client", kind: "laptop", x: 0, y: 0, accent: "teal", step: 0 },
        { id: "server", label: "Server", kind: "server", x: 1.8, y: 0, accent: "amber", step: 1 },
      ],
      edges: [{ from: "client", to: "server", label: "Request", accent: "teal", step: 1 }],
    },
    defaultLayout: "graphic-only",
    altLayouts: [],
    whenToUse:
      "Dark-mode animated isometric 3D technical architecture diagram (up to 24 nodes, 48 edges, 16 callouts) for multi-step workflows. Supports optional customIcon: { paths: string[], fill?: boolean } (SVG path d strings in a -12..12 box) on any node when none of the 10 built-in kind icons fit.",
  },
  TechBadge: {
    propsSchema: TechBadgeProps,
    defaultProps: { title: "Next.js", icon: "nextjs", tone: "accent" },
    defaultLayout: "lower-third",
    altLayouts: ["blurred-behind", "pip-bubble"],
    whenToUse:
      "A floating animated tech/brand callout pill with icon, title, and optional subtitle.",
  },
  ValidationChecklist: {
    propsSchema: ValidationChecklistProps,
    defaultProps: {
      title: "Server Validation",
      status: "Verified",
      items: [
        { text: "Auth Token", state: "check" },
        { text: "File Type & Size", state: "check" },
      ],
    },
    defaultLayout: "blurred-behind",
    altLayouts: ["graphic-only"],
    whenToUse:
      "An animated verification or validation checklist card with per-item check/cross/pending states.",
  },
  UploadProgress: {
    propsSchema: UploadProgressProps,
    defaultProps: { title: "Direct Upload", subtitle: "PUT → S3", percent: 100, status: "200 OK" },
    defaultLayout: "lower-third",
    altLayouts: ["blurred-behind", "graphic-only"],
    whenToUse:
      "An animated progress bar card for uploads, builds, deployments, or transfer completion.",
  },
  CodeCard: {
    propsSchema: CodeCardProps,
    defaultProps: {
      title: "upload.ts",
      language: "ts",
      lines: [
        { text: "- const url = await proxyUpload(file);", kind: "removed" },
        { text: "+ const url = await generateUploadUrl();", kind: "added" },
      ],
    },
    defaultLayout: "blurred-behind",
    altLayouts: ["graphic-only"],
    whenToUse:
      "A compact code snippet or before/after diff card with syntax-like add/remove/highlight lines.",
  },
  KeyShortcut: {
    propsSchema: KeyShortcutProps,
    defaultProps: { keys: ["⌘", "K"], label: "Command Palette", subtitle: "Quick action" },
    defaultLayout: "lower-third",
    altLayouts: ["blurred-behind", "graphic-only"],
    whenToUse: "Animated keyboard shortcut keycaps with action label and optional subtitle.",
  },
  AnnotationSpotlight: {
    propsSchema: AnnotationSpotlightProps,
    defaultProps: {
      variant: "box",
      label: "Key detail",
      targetX: 50,
      targetY: 50,
      targetW: 44,
      targetH: 24,
      dimBackground: true,
    },
    defaultLayout: "blurred-behind",
    altLayouts: ["graphic-only"],
    whenToUse:
      "Animated SVG annotation (highlight box, arrow, or underline) with optional spotlight dim over a screen recording.",
  },
  MetricChart: {
    propsSchema: MetricChartProps,
    defaultProps: {
      title: "Weekly Growth",
      chartType: "bar",
      counterTarget: 12400,
      counterPrefix: "",
      counterSuffix: "+",
      data: [
        { label: "W1", value: 2400 },
        { label: "W2", value: 5200 },
        { label: "W3", value: 8900 },
        { label: "W4", value: 12400 },
      ],
    },
    defaultLayout: "blurred-behind",
    altLayouts: ["graphic-only"],
    whenToUse:
      "Animated bar or line chart with a ticking number counter for metrics, growth, and benchmarks.",
  },
  SplitCompare: {
    propsSchema: SplitCompareProps,
    defaultProps: {
      title: "Before vs After",
      leftTitle: "Before",
      rightTitle: "After",
      leftItems: ["Slow proxy", "Manual retry"],
      rightItems: ["Direct PUT", "Instant URL"],
    },
    defaultLayout: "blurred-behind",
    altLayouts: ["graphic-only"],
    whenToUse: "A two-column Before vs After or Old vs New comparison card.",
  },
};

/**
 * Resolution order per PHASE1 §2: componentDefaults ← props ← overrides.
 * Returns null when the merged result doesn't validate.
 */
export function resolveSceneProps(
  component: SceneComponentId,
  props: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> | null {
  const meta = SCENE_REGISTRY[component];
  const merged = { ...meta.defaultProps, ...props, ...overrides };
  const parsed = meta.propsSchema.safeParse(merged);
  return parsed.success ? (parsed.data as Record<string, unknown>) : null;
}
