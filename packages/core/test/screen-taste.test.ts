import { describe, expect, it } from "vite-plus/test";
import {
  mapFromKeptSpans,
  buildScreenTimelineDigest,
  looksLikeCreditCard,
  matchSecretTokens,
  mergeScreenFocus,
  planScreenTaste,
  resolveScreenFocus,
  type LlmCompleteRequest,
  type LlmProvider,
  type OcrFrameObservation,
  type OcrWord,
  type ScreenFocusCue,
  type Transcript,
} from "../src";

function word(text: string, x: number, y = 0.2, w = 0.12, h = 0.04): OcrWord {
  return { text, x, y, w, h, conf: 95 };
}

describe("PII redaction matchers", () => {
  it("matches emails, phone numbers, non-loopback IPv4s, home usernames, and Luhn-valid cards when includePii is true", () => {
    const words: OcrWord[] = [
      word("contact:", 0.05, 0.1),
      word("alice.dev@company.io", 0.2, 0.1, 0.22),
      word("phone:", 0.05, 0.2),
      word("+1-415-555-0199", 0.2, 0.2, 0.18),
      word("host:", 0.05, 0.3),
      word("192.168.1.42", 0.2, 0.3, 0.15),
      word("/Users/yasirkhan/secrets/app.ts", 0.05, 0.4, 0.35),
      word("4532-0151-1283-0366", 0.05, 0.5, 0.25),
    ];

    const withoutPii = matchSecretTokens(words, { includeDefaults: true, includePii: false });
    expect(withoutPii).toHaveLength(0);

    const withPii = matchSecretTokens(words, { includeDefaults: false, includePii: true });
    expect(withPii.length).toBeGreaterThanOrEqual(5);
  });

  it("ignores loopback IPs, version numbers, and non-Luhn digit runs", () => {
    const words: OcrWord[] = [
      word("http://127.0.0.1:5174", 0.1, 0.1, 0.2),
      word("0.0.0.0", 0.1, 0.2, 0.1),
      word("v2.14.0", 0.1, 0.3, 0.1),
      word("4532-0151-1283-0367", 0.1, 0.4, 0.25), // bad Luhn check digit
    ];
    expect(looksLikeCreditCard("4532-0151-1283-0366")).toBe(true);
    expect(looksLikeCreditCard("4532-0151-1283-0367")).toBe(false);

    const hits = matchSecretTokens(words, { includeDefaults: false, includePii: true });
    expect(hits).toHaveLength(0);
  });
});

describe("ScreenFocusCue resolution & overlap sanitization", () => {
  const map = mapFromKeptSpans([
    { srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 },
    { srcIn: 15, srcOut: 25, outIn: 10, outOut: 20 },
  ]);

  it("maps source focus cues across cuts and trims overlapping zoom cues", () => {
    const cues: ScreenFocusCue[] = [
      {
        id: "z1",
        srcStart: 2,
        srcEnd: 8,
        rect: { x: 0.1, y: 0.2, w: 0.4, h: 0.2 },
        kind: "zoom+highlight",
        zoomScale: 1.7,
        highlightStyle: "spotlight",
        color: "#FACC15",
        easeSec: 0.35,
      },
      {
        id: "z2",
        srcStart: 5,
        srcEnd: 18,
        rect: { x: 0.5, y: 0.5, w: 0.3, h: 0.2 },
        kind: "zoom",
        zoomScale: 1.5,
        highlightStyle: "box",
        color: "#38BDF8",
        easeSec: 0.35,
      },
    ];

    const resolved = resolveScreenFocus(cues, map);
    // z1 gets trimmed at outStart=5 where z2 begins; z2 splits across the cut (5..10 and 10..13)
    expect(resolved).toHaveLength(3);
    expect(resolved[0]).toMatchObject({ id: "z1", outStart: 2, outEnd: 5 });
    expect(resolved[1]).toMatchObject({ id: "z2", outStart: 5, outEnd: 10 });
    expect(resolved[2]).toMatchObject({ id: "z2", outStart: 10, outEnd: 13 });
  });

  it("merges auto and manual focus cues while honoring hiddenIds", () => {
    const auto: ScreenFocusCue[] = [
      {
        id: "focus-auto-1",
        srcStart: 1,
        srcEnd: 4,
        rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 },
        kind: "zoom",
        zoomScale: 1.6,
        highlightStyle: "spotlight",
        color: "#FACC15",
        easeSec: 0.35,
      },
    ];
    const mergedHidden = mergeScreenFocus(auto, [], ["focus-auto-1"]);
    expect(mergedHidden).toHaveLength(0);
  });
});

describe("planScreenTaste (Screen Taste Director)", () => {
  const transcript: Transcript = {
    language: "en",
    words: [
      { text: "Run", start: 0.5, end: 0.8 },
      { text: "pnpm", start: 0.9, end: 1.2 },
      { text: "build", start: 1.3, end: 1.8 },
      { text: "and", start: 2.0, end: 2.2 },
      { text: "watch", start: 2.3, end: 2.6 },
      { text: "deploy", start: 3.0, end: 3.5 },
    ],
  };

  const frames: OcrFrameObservation[] = [
    {
      tSec: 1.0,
      words: [
        word("$", 0.08, 0.3, 0.02, 0.03),
        word("pnpm", 0.11, 0.3, 0.08, 0.03),
        word("build", 0.2, 0.3, 0.09, 0.03),
        word("AcmeInternalClient", 0.7, 0.05, 0.22, 0.03),
      ],
    },
  ];

  it("builds a spatially grounded digest, snaps focus rects to OCR text, and grounds contextual PII", async () => {
    const digest = buildScreenTimelineDigest(frames, transcript);
    expect(digest).toHaveLength(1);
    expect(digest[0]!.lines.some((l) => l.text.includes("pnpm build"))).toBe(true);

    let capturedSystem = "";
    const fakeProvider: LlmProvider = {
      name: "mock-taste",
      usage: [],
      async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
        capturedSystem = req.system;
        return req.schema.parse({
          focusCues: [
            {
              srcStart: 0.5,
              srcEnd: 3.5,
              kind: "zoom+highlight",
              highlightStyle: "spotlight",
              zoomScale: 1.8,
              targetText: "pnpm build",
              reason: "Highlight the terminal build command as speaker mentions it",
            },
          ],
          piiTerms: [
            {
              text: "AcmeInternalClient",
              reason: "Private client name visible in window title",
            },
          ],
        });
      },
    };

    const result = await planScreenTaste({
      transcript,
      frames,
      sourceDurationSec: 5.0,
      provider: fakeProvider,
      instructions: "Always zoom into terminal commands and blur client names.",
    });

    expect(capturedSystem).toContain("Always zoom into terminal commands and blur client names.");
    expect(result.focusCues).toHaveLength(1);
    // Snapped around the OCR line "$ pnpm build" (x~0.08..0.29, y~0.30..0.33 + 0.03 pad)
    expect(result.focusCues[0]!.rect.x).toBeLessThan(0.1);
    expect(result.focusCues[0]!.rect.y).toBeCloseTo(0.27, 2);
    expect(result.piiRedactions).toHaveLength(1);
    expect(result.piiRedactions[0]!.label).toBe("pii");
    expect(result.piiRedactions[0]!.rect.x).toBeGreaterThan(0.65);
  });
});
