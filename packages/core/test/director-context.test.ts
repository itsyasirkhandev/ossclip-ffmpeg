import { describe, expect, it } from "vite-plus/test";
import {
  aiVisualRedactionsToRedactions,
  formatDirectorContext,
  generateCaptionChoreography,
  generateSfxPlan,
  produceScenes,
  type LlmCompleteRequest,
  type LlmProvider,
  type LoadedSfxSound,
  type ProducerDirectorContext,
  type Transcript,
} from "../src/index";

const mkTranscript = (n: number): Transcript => ({
  language: "en",
  words: Array.from({ length: n }, (_, i) => ({
    text: `word${i}`,
    start: i * 0.5,
    end: i * 0.5 + 0.4,
  })),
});

class RecordingProvider implements LlmProvider {
  readonly name = "recording";
  readonly usage = [];
  readonly requests: Array<{ schemaName?: string; user: string; mediaCount: number }> = [];

  constructor(
    private readonly responder: (req: { schemaName?: string; user: string }) => unknown,
  ) {}

  async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
    this.requests.push({
      schemaName: req.schemaName,
      user: req.user,
      mediaCount: req.media?.length ?? 0,
    });
    const raw = this.responder({ schemaName: req.schemaName, user: req.user });
    return req.schema.parse(raw);
  }
}

describe("formatDirectorContext", () => {
  it("formats intent, speaker, aspect, locked decisions, and capped instructions", () => {
    const longInstructions = "Use crisp sans-serif punchy copy. ".repeat(100);
    const ctx: ProducerDirectorContext = {
      intent: "Show how our CLI cuts dead air in 10 seconds",
      speaker: "Ahsan",
      aspect: "16:9",
      instructions: longInstructions,
      locked: {
        captionsEnabled: true,
        captionTheme: "founder",
        captionThemeLocked: true,
        jumpCutsEnabled: false,
        forceComponent: "StatCard",
        sfxEnabled: true,
        sfxLevel: "subtle",
        choreographCaptions: true,
        redactionsEnabled: false,
        colorGrade: "warm",
      },
    };
    const formatted = formatDirectorContext(ctx, {
      includeIntentAndSpeaker: true,
      includeAspect: true,
      includeLocks: true,
      maxInstructionsChars: 120,
    });
    expect(formatted).toContain(
      "Video about (user intent): Show how our CLI cuts dead air in 10 seconds",
    );
    expect(formatted).toContain("Speaker: Ahsan");
    expect(formatted).toContain("Target frame: 16:9");
    expect(formatted).toContain("captions: ON (theme: founder (user-locked))");
    expect(formatted).toContain("jump-cuts: OFF (--no-jump-cuts)");
    expect(formatted).toContain("color-grade: warm");
    expect(formatted).toContain("force-component: StatCard (locked)");
    expect(formatted).toContain("sfx: ON (level: subtle)");
    expect(formatted).toContain("caption-choreography: ON");
    expect(formatted).toContain("visual-redactions: OFF (do NOT emit visualRedactions)");
    expect(formatted).toContain("User taste instructions (--instructions):");
    expect(formatted).toContain("…");
  });
});

describe("produceScenes context propagation & redaction locks", () => {
  const transcript = mkTranscript(16);

  function makeDirectorProvider() {
    return new RecordingProvider(({ schemaName }) => {
      if (schemaName === "beat_sheet") {
        return {
          hook: "Cut dead air fast",
          coverText: "CUT DEAD AIR",
          moments: [
            {
              startWord: 0,
              endWord: 5,
              purpose: "Open with main claim",
              onScreenCopy: "10X FASTER",
              sceneKind: "TitleCard",
            },
            {
              startWord: 6,
              endWord: 11,
              purpose: "Show second beat",
              onScreenCopy: "ZERO FLUFF",
              sceneKind: "TitleCard",
            },
          ],
          visualRedactions: [
            { startWord: 2, endWord: 4, x: 0.1, y: 0.2, w: 0.3, h: 0.1, label: "api_key" },
          ],
        };
      }
      if (schemaName === "scene_props_batch") {
        return {
          scenes: [
            { index: 0, props: { title: "10X FASTER" } },
            { index: 1, props: { title: "ZERO FLUFF" } },
          ],
        };
      }
      return { title: "FALLBACK" };
    });
  }

  it("passes locked decisions, instructions, intent, speaker, aspect, and proxy media to Call 1 and Call 2", async () => {
    const provider = makeDirectorProvider();
    const res = await produceScenes(provider, {
      transcript,
      outputDuration: 8,
      intent: "Launch demo for OSSClip",
      speaker: "Ahsan",
      aspect: "16:9",
      media: [{ filePath: "/tmp/proxy.mp4", mimeType: "video/mp4" }],
      directorContext: {
        intent: "Launch demo for OSSClip",
        speaker: "Ahsan",
        aspect: "16:9",
        instructions: "Keep all labels under 3 words.",
        locked: {
          captionsEnabled: true,
          captionTheme: "punch",
          captionThemeLocked: true,
          jumpCutsEnabled: true,
          sfxEnabled: true,
          sfxLevel: "normal",
          choreographCaptions: false,
          redactionsEnabled: true,
        },
      },
    });

    expect(res.visualRedactions).toHaveLength(1);
    expect(provider.requests).toHaveLength(2);

    const call1 = provider.requests[0]!;
    expect(call1.schemaName).toBe("beat_sheet");
    expect(call1.mediaCount).toBe(1);
    expect(call1.user).toContain("Keep all labels under 3 words.");
    expect(call1.user).toContain("theme: punch (user-locked)");
    expect(call1.user).toContain("visual-redactions: ON");

    const call2 = provider.requests[1]!;
    expect(call2.schemaName).toBe("scene_props_batch");
    expect(call2.mediaCount).toBe(1);
    expect(call2.user).toContain("Video about (user intent): Launch demo for OSSClip");
    expect(call2.user).toContain("Speaker: Ahsan");
    expect(call2.user).toContain("Target frame: 16:9");
    expect(call2.user).toContain("Keep all labels under 3 words.");
  });

  it("strips visualRedactions deterministically when locked.redactionsEnabled is false", async () => {
    const provider = makeDirectorProvider();
    const res = await produceScenes(provider, {
      transcript,
      outputDuration: 8,
      intent: "Launch demo",
      directorContext: {
        intent: "Launch demo",
        locked: {
          captionsEnabled: true,
          jumpCutsEnabled: true,
          sfxEnabled: false,
          choreographCaptions: false,
          redactionsEnabled: false,
        },
      },
    });
    expect(res.visualRedactions).toBeUndefined();
    expect(provider.requests[0]!.user).toContain("visual-redactions: OFF");
  });
});

describe("SFX and caption choreography receive user intent & instructions", () => {
  it("passes intent and instructions into generateSfxPlan and generateCaptionChoreography", async () => {
    const transcript = mkTranscript(8);
    const sfxProvider = new RecordingProvider(() => ({ placements: [] }));
    const sounds: LoadedSfxSound[] = [
      {
        id: "whoosh",
        kind: "sound",
        file: "whoosh.mp3",
        absPath: "/tmp/whoosh.mp3",
        packName: "bundled",
        whenToUse: "scene transitions",
        tags: ["transition"],
        gain: 1,
      },
    ];
    await generateSfxPlan(
      sfxProvider,
      transcript,
      {
        hook: "Hook",
        moments: [
          { startWord: 0, endWord: 3, purpose: "open", onScreenCopy: "HI", sceneKind: "none" },
        ],
      },
      sounds,
      "normal",
      undefined,
      {
        intent: "Calm technical walkthrough",
        speaker: "Ahsan",
        instructions: "Minimal audio cues.",
      },
    );
    expect(sfxProvider.requests[0]!.user).toContain(
      "Video about (user intent): Calm technical walkthrough",
    );
    expect(sfxProvider.requests[0]!.user).toContain("Minimal audio cues.");

    const choreoProvider = new RecordingProvider(() => ({
      phrases: [
        { startWord: 0, endWord: 3, role: "hook" },
        { startWord: 4, endWord: 7, role: "body" },
      ],
      emphasis: [{ word: 1, scale: 1.25 }],
    }));
    await generateCaptionChoreography(choreoProvider, {
      words: transcript.words.map((w) => ({
        text: w.text,
        start: w.start,
        end: w.end,
        srcStart: w.start,
      })),
      aspect: "9:16",
      directorContext: { intent: "High-energy launch reel", instructions: "Emphasize numbers." },
    });
    expect(choreoProvider.requests[0]!.user).toContain(
      "Video about (user intent): High-energy launch reel",
    );
    expect(choreoProvider.requests[0]!.user).toContain("Emphasize numbers.");
  });
});

describe("aiVisualRedactionsToRedactions", () => {
  it("maps word spans to source timestamps and clamps boxes", () => {
    const transcript = mkTranscript(6);
    const out = aiVisualRedactionsToRedactions(
      [
        { startWord: 1, endWord: 3, x: -0.1, y: 0.2, w: 0.5, h: 0.9, label: "token" },
        { startWord: 99, endWord: 100, x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
      ],
      transcript,
      "pixelate",
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      id: "ai-redact-0-1-3",
      srcStart: 0.5,
      srcEnd: 1.9,
      style: "pixelate",
      label: "token",
      source: "auto",
    });
    expect(out[0]!.rect.x).toBe(0);
    expect(out[0]!.rect.y).toBeCloseTo(0.1, 5);
    expect(out[0]!.rect.h).toBe(0.9);
  });
});
