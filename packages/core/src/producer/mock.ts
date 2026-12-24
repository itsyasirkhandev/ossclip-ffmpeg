import type { z } from "zod/v4";
import type { LlmCompleteRequest, LlmProvider } from "./provider";
import { estimateTokens, type LlmUsage } from "./usage";

const MOCK_KINDS = [
  "TitleCard",
  "none",
  "StatCard",
  "none",
  "FlowDiagram",
  "none",
  "RuleCard",
] as const;

function computeMockWindow(
  user: string,
  wordCount: number,
  clip: boolean,
): { start: number; end: number } {
  if (!clip) return { start: 0, end: wordCount - 1 };
  const targetSec = Number.parseFloat(
    /Target clip length: ~(\d+(?:\.\d+)?)s/.exec(user)?.[1] ?? "60",
  );
  const start = Math.min(Math.floor(wordCount * 0.4), Math.max(0, wordCount - 2));
  const end = Math.min(wordCount - 1, start + Math.max(3, Math.round(targetSec * 2.8)));
  return { start, end };
}

function buildMockMoments(winStart: number, winEnd: number) {
  const per = Math.max(3, Math.ceil((winEnd - winStart + 1) / 6));
  const moments = [];
  for (let start = winStart, k = 0; start <= winEnd && moments.length < 8; start += per, k++) {
    moments.push({
      startWord: start,
      endWord: Math.min(start + per - 1, winEnd),
      purpose: `beat ${k + 1}`,
      onScreenCopy: `BEAT ${k + 1}`,
      sceneKind: MOCK_KINDS[k % MOCK_KINDS.length]!,
    });
  }
  return moments;
}

export class MockProvider implements LlmProvider {
  readonly name = "mock";
  readonly usage: LlmUsage[] = [];

  async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
    const result = this.dispatch(req);
    this.usage.push({
      provider: this.name,
      schemaName: req.schemaName,
      inputTokens: estimateTokens(`${req.system}\n${req.user}`),
      outputTokens: estimateTokens(JSON.stringify(result)),
      reportedCostUsd: 0,
      exact: false,
      billed: false,
      ms: 0,
    });
    return result;
  }

  private dispatch<T>(req: LlmCompleteRequest<T>): T {
    if (req.schemaName === "beat_sheet" || req.schemaName === "clip_beat_sheet") {
      return this.beatSheet(req.user, req.schema, req.schemaName === "clip_beat_sheet");
    }
    if (req.schemaName === "transcript_repair") return req.schema.parse({ repairs: [] });
    if (req.schemaName === "sfx_plan") return this.sfxPlan(req.user, req.schema);
    if (req.schemaName === "logo_flags") return req.schema.parse({ names: [] });
    if (req.schemaName === "caption_choreography")
      return this.captionChoreography(req.user, req.schema);
    if (req.schemaName === "FeedbackRevisionPlan")
      return this.feedbackRevisionPlan(req.user, req.schema);
    return this.sceneProps(req.user, req.schema, req.schemaName);
  }

  private beatSheet<T>(user: string, schema: z.ZodType<T>, clip: boolean): T {
    const wordCount = (user.match(/\[\d+\]/g) ?? []).length;
    const { start: winStart, end: winEnd } = computeMockWindow(user, wordCount, clip);
    const moments = buildMockMoments(winStart, winEnd);
    const sheet = {
      hook: "MOCK HOOK",
      moments,
      ...(clip
        ? {
            highlight: {
              startWord: winStart,
              endWord: winEnd,
              reason: "mock: fixed 40%-in window",
            },
          }
        : {}),
    };
    return schema.parse(sheet);
  }

  private sfxPlan<T>(user: string, schema: z.ZodType<T>): T {
    const ids = [...user.matchAll(/^- ([a-z0-9-]+): /gm)].map((m) => m[1]!);
    const wordCount = (user.match(/\[\d+\]/g) ?? []).length;
    const max = Number.parseInt(/Place AT MOST (\d+) sound effects/.exec(user)?.[1] ?? "0", 10);
    const n = Math.min(Number.isFinite(max) ? max : 0, ids.length > 0 ? wordCount : 0);
    const placements = [];
    for (let k = 0; k < n; k++) {
      placements.push({
        soundId: ids[k % ids.length]!,
        word: Math.min(wordCount - 1, Math.floor(((k + 1) * wordCount) / (n + 1))),
        rationale: `mock: evenly spaced placement ${k + 1} of ${n}`,
      });
    }
    return schema.parse({ placements });
  }

  private captionChoreography<T>(user: string, schema: z.ZodType<T>): T {
    const indices = [...user.matchAll(/\[(\d+)\|/g)].map((m) => Number.parseInt(m[1]!, 10));
    const n = indices.length;
    if (n === 0) {
      return schema.parse({ phrases: [], emphasis: [] });
    }
    const phrases: Array<{
      startWord: number;
      endWord: number;
      role?: "hook" | "body" | "impact";
    }> = [];
    const chunkSize = 4;
    for (let start = 0; start < n; start += chunkSize) {
      const end = Math.min(n - 1, start + chunkSize - 1);
      phrases.push({
        startWord: start,
        endWord: end,
        role: start === 0 ? "hook" : "body",
      });
    }
    const emphasis = [{ word: Math.min(n - 1, 2), scale: 1.25 }];
    return schema.parse({ phrases, emphasis });
  }

  private sceneProps<T>(_user: string, schema: z.ZodType<T>, schemaName: string): T {
    const canned: Record<string, unknown> = {
      TitleCard_props: {
        eyebrow: "MOCK",
        title: "THE RAW TAKE",
        emphasis: "861%",
        sub: "becomes a clean edit",
      },
      StatCard_props: {
        label: "FILLERS REMOVED",
        value: "+100%",
        caption: "MORE SIGNAL. LESS UM.",
        inverted: true,
      },
      RuleCard_props: {
        kicker: "PRODUCER RULE",
        text: "SHOW, THEN TELL",
        struck: "NOT: WALLS OF TEXT",
      },
      StrikethroughReveal_props: {
        lines: [
          { text: "MORE WORDS", struck: true },
          { text: "MORE SIGNAL", struck: false },
        ],
      },
      FlowDiagram_props: { nodes: ["RAW TAKE", "CUT", "PRODUCED"], emphasizeLast: true },
      TerminalMock_props: {
        windows: [
          {
            title: "clipyk-01",
            lines: ["$ clipyk produce raw.mp4", "▸ transcribing…", "▸ cutting…"],
          },
          { title: "clipyk-02", lines: ["▸ rendering…", "✓ done"] },
        ],
        fanOut: "OUTPUT ×1",
      },
      ChatMock_props: {
        messages: [
          { from: "user", text: "can it cut my ums?" },
          { from: "agent", text: "already did." },
        ],
      },
      ScreenshotFrame_props: { label: "REVIEW STATUS: TODAY", kenBurns: true },
    };
    const props = canned[schemaName];
    if (!props) throw new Error(`mock provider: unknown schema ${schemaName}`);
    return schema.parse(props);
  }

  private feedbackRevisionPlan<T>(user: string, schema: z.ZodType<T>): T {
    const parsed = JSON.parse(user) as {
      openFeedback?: Array<{
        id: string;
        timestampSec: number;
        endTimestampSec?: number;
        box: { x: number; y: number; w: number; h: number };
        note: string;
      }>;
    };
    const notes = parsed.openFeedback ?? [];
    const redactionsToAdd = notes
      .filter((n) => /blur|redact|hide|mask|pixelate/i.test(n.note))
      .map((n) => ({
        srcStart: n.timestampSec,
        srcEnd: n.endTimestampSec ?? n.timestampSec + 2,
        rect: n.box,
        style: /pixelate/i.test(n.note) ? "pixelate" : "blur",
        label: n.note.slice(0, 40),
      }));
    const zoomRegionsToAdd = notes
      .filter((n) => !/blur|redact|hide|mask|pixelate/i.test(n.note))
      .map((n) => ({
        startSec: n.timestampSec,
        endSec: n.endTimestampSec ?? n.timestampSec + 2,
        x: Math.min(1, Math.max(0, n.box.x + n.box.w / 2)),
        y: Math.min(1, Math.max(0, n.box.y + n.box.h / 2)),
        scale: 1.5,
      }));
    return schema.parse({
      summary: `Applied ${notes.length} review note(s) (mock).`,
      redactionsToAdd,
      zoomRegionsToAdd,
      resolvedIds: notes.map((n) => n.id),
    });
  }
}
