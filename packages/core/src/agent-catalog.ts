import { CAPTION_THEME_IDS } from "./captions";
import { GRADE_PRESETS } from "./color-grade";
import { FRAME_STYLE_DEFAULTS, GRADIENT_DIRECTIONS, WALLPAPER_COUNT } from "./frame-style";
import { REDACTION_STYLES } from "./redactions-schema";
import { SCENE_REGISTRY } from "./scene-registry";
import { HIGHLIGHT_STYLES, SCREEN_FOCUS_KINDS } from "./screen-focus";

export const AGENT_CATALOG_SECTIONS = ["scenes", "graphics", "captions", "grades", "frames", "focus", "cli"] as const;
export type AgentCatalogSection = (typeof AGENT_CATALOG_SECTIONS)[number];

/** Compact, human/agent-readable prop hints per scene template (avoids verbose JSON Schema bloat). */
const SCENE_TEMPLATE_SPECS: Record<
  string,
  { summary: string; props: Record<string, string> }
> = {
  TitleCard: {
    summary: "Headline card with optional eyebrow, big emphasized token, and subtitle",
    props: {
      title: "string (1..48, required, omit emphasis token here)",
      eyebrow: "string (<=28, optional)",
      emphasis: "string (<=16, optional punch word/number)",
      sub: "string (<=64, optional)",
    },
  },
  StatCard: {
    summary: "Big metric callout (value + label + optional caption)",
    props: {
      label: "string (1..28, required)",
      value: "string (1..12, required, e.g. '3.4x' or '120ms')",
      caption: "string (<=40, optional)",
      inverted: "boolean (default false)",
    },
  },
  RuleCard: {
    summary: "Short principle/rule card with optional struck-through alternative",
    props: {
      kicker: "string (1..24, required)",
      text: "string (1..40, required)",
      struck: "string (<=40, optional rejected alternative)",
    },
  },
  StrikethroughReveal: {
    summary: "1..4 lines with optional strikethrough and cross/check verdict glyphs",
    props: {
      lines: "array(1..4) of { text: string(1..32), struck?: boolean, mark?: 'none'|'cross'|'check' }",
    },
  },
  BulletList: {
    summary: "2..5 parallel bullet items with optional kicker title",
    props: {
      title: "string (<=28, optional)",
      items: "string[] (2..5 items, each 1..36 chars)",
    },
  },
  FlowDiagram: {
    summary: "2..5 connected pipeline nodes",
    props: {
      nodes: "string[] (2..5 nodes, each 1..16 chars)",
      emphasizeLast: "boolean (default true)",
    },
  },
  ChatMock: {
    summary: "Short user/agent chat exchange",
    props: {
      messages: "array(1..4) of { from: 'user'|'agent', text: string(1..60) }",
    },
  },
  TerminalMock: {
    summary: "1..5 mini terminal windows with optional fanOut label",
    props: {
      windows: "array(1..5) of { title: string(<=24), lines: string[](1..6, <=40) }",
      fanOut: "string (<=20, optional)",
    },
  },
};

const CLI_TOOLBELT = [
  { cmd: "ossclip agent inspect <video|workdir>", does: "probe video, init workdir, show current plan summary" },
  { cmd: "ossclip agent transcribe <video|workdir> [--words --from S --to E]", does: "run/read whisper transcript (compact segments by default)" },
  { cmd: "ossclip agent frames <video|workdir> --at 3.5,12 --grid", does: "extract keyframes with optional 0..1 coordinate grid" },
  { cmd: "ossclip agent catalog [--section scenes|captions|grades|frames|focus|cli] [--template Name]", does: "query exact template props, presets, and CLI options on demand" },
  { cmd: "ossclip agent plan <video|workdir> --stdin|--file|--show|--clear", does: "validate and apply focusCues, redactions, scenes, cuts, captions, styling to overrides.json" },
  { cmd: "ossclip agent preview <video|workdir> [--at ...]", does: "render 1-frame FFmpeg PNGs with blurs + spotlights + zooms applied for visual QA" },
  { cmd: "ossclip agent render <video|workdir> -o out.mp4 [--captions --cleanup standard]", does: "deterministic FFmpeg render of the full edit plan" },
  { cmd: "ossclip cover [workdir] --text <headline> --at <sec>", does: "generate/update a cover thumbnail image without re-rendering video" },
  { cmd: "ossclip separate <video> / ossclip combine <video> <audio>", does: "split or remux video and audio tracks for external audio cleanup" },
  { cmd: "ossclip analyze <video> --format fcpxml|premiere-project|resolve-edl|cut-clip", does: "export deterministic silence/cut markers or a cut clip for external NLEs" },
  { cmd: "ossclip edit [workdir]", does: "open the browser timeline editor on the same overrides.json" },
] as const;

export function getAgentCatalog(opts: {
  section?: AgentCatalogSection;
  template?: string;
} = {}): Record<string, unknown> {
  if (opts.template) {
    const spec = SCENE_TEMPLATE_SPECS[opts.template];
    if (!spec || !(opts.template in SCENE_REGISTRY)) {
      throw new Error(
        `unknown scene template '${opts.template}' — available: ${Object.keys(SCENE_TEMPLATE_SPECS).join(", ")}`,
      );
    }
    return { template: opts.template, ...spec };
  }

  switch (opts.section) {
    case "scenes":
      return {
        section: "scenes",
        usage: "Pass in plan.scenes: [{ id?, component, props, srcStart, srcEnd }]",
        templates: SCENE_TEMPLATE_SPECS,
      };
    case "graphics":
      return {
        section: "graphics",
        usage: "Pass in plan.graphics: [{ id?, filePath, srcStart, srcEnd, rect: {x,y,w,h}, look?: 'overlay'|'card', align?: 'center'|'bottom', label? }]",
        supportedFormats: [".svg (300 DPI transparent raster)", ".png", ".gif (animated)", ".webm/.mov/.mp4 (animated video)"],
        animationBehavior: "Auto 0.25s alpha fade-in/out + subtle slide-up entrance; 'card' dims video behind graphic.",
      };
    case "captions":
      return {
        section: "captions",
        themes: CAPTION_THEME_IDS,
        planFields: {
          captionsHidden: "boolean",
          captionTheme: CAPTION_THEME_IDS.join(" | "),
          captionEdits: "[{ srcStart: number, was: string, text: string }]",
          hideCaptionWords: "[{ srcStart: number, was: string }]",
        },
      };
    case "grades":
      return {
        section: "grades",
        presets: Object.keys(GRADE_PRESETS),
        planField: "colorGrade: { preset: '<preset>', intensity?: 0..1 } | false",
      };
    case "frames":
      return {
        section: "frames",
        defaults: FRAME_STYLE_DEFAULTS,
        gradientDirections: GRADIENT_DIRECTIONS,
        bundledWallpapers: `wallpaper-01.jpg .. wallpaper-${String(WALLPAPER_COUNT).padStart(2, "0")}.jpg`,
        backgrounds: [
          "{ type: 'solid', color: '#RRGGBB' }",
          "{ type: 'gradient', from: '#RRGGBB', to: '#RRGGBB', direction: 'to-br' }",
          "{ type: 'wallpaper', file: 'wallpaper-01.jpg' }",
        ],
      };
    case "focus":
      return {
        section: "focus",
        focusKinds: SCREEN_FOCUS_KINDS,
        highlightStyles: HIGHLIGHT_STYLES,
        redactionStyles: REDACTION_STYLES,
        rectFormat: "{ x, y, w, h } normalized 0..1 from top-left",
      };
    case "cli":
      return {
        section: "cli",
        commands: CLI_TOOLBELT,
      };
    default:
      // Ultra-compact index so calling `catalog` with no flags never bloats context.
      return {
        sections: AGENT_CATALOG_SECTIONS,
        sceneTemplates: Object.fromEntries(
          Object.entries(SCENE_TEMPLATE_SPECS).map(([name, s]) => [name, s.summary]),
        ),
        captionThemes: CAPTION_THEME_IDS,
        colorGrades: Object.keys(GRADE_PRESETS),
        hint: "Call `ossclip agent catalog --section <name>` or `--template <Name>` for exact field schemas.",
      };
  }
}
