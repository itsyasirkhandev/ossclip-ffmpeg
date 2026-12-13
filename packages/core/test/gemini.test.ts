import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod/v4";
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_FLASH_LITE_MODEL,
  GEMINI_HYDROGEN_MODEL,
  GEMINI_MODEL_RATE_LIMITS,
  GeminiProvider,
  GeminiRateLimiter,
  createTieredProvider,
} from "../src/producer/index";

const SimpleSchema = z.object({ ok: z.boolean() });

function okResponse(payload: unknown, inputTokens = 10, outputTokens = 5) {
  return new Response(
    JSON.stringify({
      candidates: [
        { finishReason: "STOP", content: { parts: [{ text: JSON.stringify(payload) }] } },
      ],
      usageMetadata: { promptTokenCount: inputTokens, candidatesTokenCount: outputTokens },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("GeminiProvider — models, low reasoning, and rate-limit fallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to gemini-4-hydrogen with expected rate limits", () => {
    expect(DEFAULT_GEMINI_MODEL).toBe("gemini-4-hydrogen");
    expect(GEMINI_MODEL_RATE_LIMITS[GEMINI_HYDROGEN_MODEL]).toEqual({
      rpm: 5,
      tpm: 250_000,
      rpd: 20,
    });
    expect(GEMINI_MODEL_RATE_LIMITS[GEMINI_FLASH_LITE_MODEL]).toEqual({
      rpm: 15,
      tpm: 250_000,
      rpd: 500,
    });
  });

  it("sends LOW thinkingLevel by default for gemini-4-hydrogen and omits thinkingConfig for flash-lite", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return okResponse({ ok: true });
      }),
    );

    const hydrogen = new GeminiProvider(GEMINI_HYDROGEN_MODEL, "test-key");
    await hydrogen.complete({
      system: "sys",
      user: "usr",
      schema: SimpleSchema,
      schemaName: "test_schema",
    });
    expect(calls[0]!.url).toContain(`/models/${GEMINI_HYDROGEN_MODEL}:generateContent`);
    expect((calls[0]!.body.generationConfig as Record<string, unknown>).thinkingConfig).toEqual({
      thinkingLevel: "LOW",
    });

    const flashLite = new GeminiProvider(GEMINI_FLASH_LITE_MODEL, "test-key");
    await flashLite.complete({
      system: "sys",
      user: "usr",
      schema: SimpleSchema,
      schemaName: "test_schema",
    });
    expect(calls[1]!.url).toContain(`/models/${GEMINI_FLASH_LITE_MODEL}:generateContent`);
    expect(
      (calls[1]!.body.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toBeUndefined();
  });

  it("falls back from gemini-4-hydrogen to gemini-3.5-flash-lite on HTTP 429", async () => {
    const seenModels: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        if (u.includes(GEMINI_HYDROGEN_MODEL)) {
          seenModels.push(GEMINI_HYDROGEN_MODEL);
          return new Response("RESOURCE_EXHAUSTED: rate limit exceeded", { status: 429 });
        }
        seenModels.push(GEMINI_FLASH_LITE_MODEL);
        return okResponse({ ok: true });
      }),
    );

    const fallbacks: Array<{ from: string; to: string; reason?: string }> = [];
    const provider = new GeminiProvider(GEMINI_HYDROGEN_MODEL, "test-key", undefined, {
      onFallback: (info) => fallbacks.push({ from: info.from, to: info.to, reason: info.reason }),
    });

    const res = await provider.complete({
      system: "sys",
      user: "usr",
      schema: SimpleSchema,
      schemaName: "beat_sheet",
    });
    expect(res).toEqual({ ok: true });
    expect(seenModels).toEqual([GEMINI_HYDROGEN_MODEL, GEMINI_FLASH_LITE_MODEL]);
    expect(fallbacks).toEqual([
      { from: GEMINI_HYDROGEN_MODEL, to: GEMINI_FLASH_LITE_MODEL, reason: "rate_limit" },
    ]);
    expect(provider.usage[0]?.model).toBe(GEMINI_FLASH_LITE_MODEL);

    // Subsequent call within cooldown goes straight to flash-lite without hitting 429 again.
    await provider.complete({
      system: "sys",
      user: "usr",
      schema: SimpleSchema,
      schemaName: "scene_props",
    });
    expect(seenModels).toEqual([
      GEMINI_HYDROGEN_MODEL,
      GEMINI_FLASH_LITE_MODEL,
      GEMINI_FLASH_LITE_MODEL,
    ]);
  });

  it("switches to gemini-3.5-flash-lite when local RPM/TPM/RPD tracker hits hydrogen limit", async () => {
    let now = 1_000_000;
    const limiter = new GeminiRateLimiter(() => now);
    const seenModels: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        seenModels.push(
          u.includes(GEMINI_HYDROGEN_MODEL) ? GEMINI_HYDROGEN_MODEL : GEMINI_FLASH_LITE_MODEL,
        );
        return okResponse({ ok: true });
      }),
    );

    const fallbacks: string[] = [];
    const provider = new GeminiProvider(GEMINI_HYDROGEN_MODEL, "test-key", undefined, {
      rateLimiter: limiter,
      onFallback: (info) => fallbacks.push(`${info.from}->${info.to}`),
    });

    // 5 RPM on hydrogen succeed; the 6th within 60s routes to flash-lite pre-flight.
    for (let i = 0; i < 6; i++) {
      await provider.complete({
        system: "sys",
        user: "usr",
        schema: SimpleSchema,
        schemaName: `call_${i}`,
      });
    }
    expect(seenModels).toEqual([
      GEMINI_HYDROGEN_MODEL,
      GEMINI_HYDROGEN_MODEL,
      GEMINI_HYDROGEN_MODEL,
      GEMINI_HYDROGEN_MODEL,
      GEMINI_HYDROGEN_MODEL,
      GEMINI_FLASH_LITE_MODEL,
    ]);
    expect(fallbacks).toEqual([`${GEMINI_HYDROGEN_MODEL}->${GEMINI_FLASH_LITE_MODEL}`]);

    // After 61 seconds, RPM window resets and hydrogen is eligible again.
    now += 61_000;
    await provider.complete({
      system: "sys",
      user: "usr",
      schema: SimpleSchema,
      schemaName: "after_minute",
    });
    expect(seenModels.at(-1)).toBe(GEMINI_HYDROGEN_MODEL);
  });

  it("enforces RPD (20/day) and TPM (250K/min) limits in GeminiRateLimiter", () => {
    const now = 1_000_000;
    const limiter = new GeminiRateLimiter(() => now);
    expect(limiter.checkLimit(GEMINI_HYDROGEN_MODEL, 250_001)).toContain("TPM limit");
    for (let i = 0; i < 20; i++) {
      limiter.recordUsage(GEMINI_HYDROGEN_MODEL, 100);
    }
    expect(limiter.checkLimit(GEMINI_HYDROGEN_MODEL, 10)).toContain("RPD limit");
  });

  it("createTieredProvider routes editorial to hydrogen and mechanical to flash-lite", async () => {
    const seenModels: string[] = [];
    process.env.GEMINI_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        seenModels.push(
          u.includes(GEMINI_HYDROGEN_MODEL) ? GEMINI_HYDROGEN_MODEL : GEMINI_FLASH_LITE_MODEL,
        );
        return okResponse({ ok: true });
      }),
    );

    const tiered = createTieredProvider("gemini");
    await tiered.complete({
      system: "sys",
      user: "usr",
      schema: SimpleSchema,
      schemaName: "beat_sheet",
      tier: "editorial",
    });
    await tiered.complete({
      system: "sys",
      user: "usr",
      schema: SimpleSchema,
      schemaName: "transcript_repair",
      tier: "mechanical",
    });
    expect(seenModels).toEqual([GEMINI_HYDROGEN_MODEL, GEMINI_FLASH_LITE_MODEL]);
  });
});
