import { describe, expect, it, afterEach, vi } from "vite-plus/test";
import { existsSync, statSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  SHARED_RECENTS,
  fixtureWorkdir,
  startTestEditServer as startEditServer,
} from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

const repairs = (offset: number) => [
  {
    startWord: 1 - offset,
    endWord: 1 - offset,
    heard: "Cloud",
    correction: "Claude",
    applied: true,
    byUser: true,
  },
  {
    startWord: 3 - offset,
    endWord: 3 - offset,
    heard: "Etan",
    correction: "n8n",
    applied: true,
    byUser: true,
  },
  { startWord: 2 - offset, endWord: 2 - offset, heard: "or", correction: "and", applied: false },
];

describe("GET /api/transcript (captions over revived material)", () => {
  it("serves the workdir's transcript verbatim, and null when absent or corrupt", async () => {
    const dir = await fixtureWorkdir();
    await writeFile(
      join(dir, "transcript.json"),
      JSON.stringify({ language: "en", words: [{ text: "um", start: 4.6, end: 4.9 }] }),
    );
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/transcript`)).json();
    expect(body.transcript.words).toEqual([{ text: "um", start: 4.6, end: 4.9 }]);

    await writeFile(join(dir, "transcript.json"), "{not json");
    const corrupt = await (await fetch(`${server.url}/api/transcript`)).json();
    expect(corrupt.transcript).toBeNull();
  });

  const TRANSCRIPT = [
    { text: "using", start: 0, end: 0.3 },
    { text: "Cloud", start: 0.3, end: 0.7 },
    { text: "or", start: 0.7, end: 0.9 },
    { text: "Etan", start: 0.9, end: 1.3 },
  ];

  it("serves transcript.json with produce's applied repairs laid back on", async () => {
    const dir = await fixtureWorkdir();
    await writeFile(
      join(dir, "transcript.json"),
      JSON.stringify({ language: "en", words: TRANSCRIPT }),
    );
    await writeFile(
      join(dir, "production.json"),
      JSON.stringify({ transcript: { language: "en", words: TRANSCRIPT }, repairs: repairs(0) }),
    );
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/transcript`)).json();
    expect(body.transcript.words.map((w: { text: string }) => w.text)).toEqual([
      "using",
      "Claude",
      "or",
      "n8n",
    ]);
    expect(body.transcript.words[1]).toMatchObject({ start: 0.3, end: 0.7 });
  });

  it("maps a --clip run's sliced repair indices back onto the full transcript", async () => {
    const dir = await fixtureWorkdir();
    await writeFile(
      join(dir, "transcript.json"),
      JSON.stringify({ language: "en", words: TRANSCRIPT }),
    );
    await writeFile(
      join(dir, "production.json"),
      JSON.stringify({
        transcript: { language: "en", words: TRANSCRIPT.slice(1) },
        repairs: repairs(1),
      }),
    );
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/transcript`)).json();
    expect(body.transcript.words.map((w: { text: string }) => w.text)).toEqual([
      "using",
      "Claude",
      "or",
      "n8n",
    ]);
  });

  it("serves production.json's captionWords — the render's own words, casing included", async () => {
    const dir = await fixtureWorkdir();
    await writeFile(
      join(dir, "transcript.json"),
      JSON.stringify({ language: "en", words: TRANSCRIPT }),
    );
    const caption = [
      { text: "using", start: 0, end: 0.3 },
      { text: "Claude", start: 0.3, end: 0.7 },
      { text: "OR", start: 0.7, end: 0.9 },
      { text: "n8n", start: 0.9, end: 1.3 },
    ];
    await writeFile(
      join(dir, "production.json"),
      JSON.stringify({
        transcript: { language: "en", words: TRANSCRIPT },
        repairs: repairs(0),
        captionWords: caption,
      }),
    );
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/transcript`)).json();
    expect(body.transcript.words).toEqual(caption);
  });

  it("splices a --clip run's captionWords into the full transcript at the window", async () => {
    const dir = await fixtureWorkdir();
    await writeFile(
      join(dir, "transcript.json"),
      JSON.stringify({ language: "en", words: TRANSCRIPT }),
    );
    await writeFile(
      join(dir, "production.json"),
      JSON.stringify({
        transcript: { language: "en", words: TRANSCRIPT.slice(2) },
        captionWords: [
          { text: "OR", start: 0.7, end: 0.9 },
          { text: "n8n", start: 0.9, end: 1.3 },
        ],
      }),
    );
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/transcript`)).json();
    expect(body.transcript.words.map((w: { text: string }) => w.text)).toEqual([
      "using",
      "Cloud",
      "OR",
      "n8n",
    ]);
  });

  it("after a re-transcribe moved the stamps, falls back to replaying repairs onto the NEW stamps", async () => {
    const dir = await fixtureWorkdir();
    const restamped = TRANSCRIPT.map((w) => ({ ...w, start: w.start + 0.05 }));
    await writeFile(
      join(dir, "transcript.json"),
      JSON.stringify({ language: "en", words: restamped }),
    );
    await writeFile(
      join(dir, "production.json"),
      JSON.stringify({
        transcript: { language: "en", words: TRANSCRIPT },
        repairs: repairs(0),
        captionWords: [{ text: "stale", start: 0, end: 0.3 }],
      }),
    );
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/transcript`)).json();
    expect(body.transcript.words.map((w: { text: string }) => w.text)).toEqual([
      "using",
      "Claude",
      "or",
      "n8n",
    ]);
    expect(body.transcript.words[1].start).toBeCloseTo(0.35);
  });

  it("serves the raw words when production.json is missing or its repairs are malformed", async () => {
    const dir = await fixtureWorkdir();
    await writeFile(
      join(dir, "transcript.json"),
      JSON.stringify({ language: "en", words: TRANSCRIPT }),
    );
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const none = await (await fetch(`${server.url}/api/transcript`)).json();
    expect(none.transcript.words).toEqual(TRANSCRIPT);
    await writeFile(
      join(dir, "production.json"),
      JSON.stringify({
        transcript: { language: "en", words: TRANSCRIPT },
        repairs: [{ startWord: "1" }],
      }),
    );
    const bad = await (await fetch(`${server.url}/api/transcript`)).json();
    expect(bad.transcript.words).toEqual(TRANSCRIPT);
  });

  it("409 with no workdir open, like every workdir endpoint", async () => {
    const server = await startEditServer(undefined, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    expect((await fetch(`${server.url}/api/transcript`)).status).toBe(409);
  });
});

async function retranscribeWorkdir(
  words: Array<{ text: string; start: number; end: number }>,
): Promise<{ dir: string; cfg: () => Record<string, unknown> }> {
  const dir = await fixtureWorkdir();
  await writeFile(join(dir, "audio.wav"), "not-a-real-wav");
  await writeFile(join(dir, "transcript.json"), JSON.stringify({ language: "en", words }));
  await writeFile(join(dir, "ggml-base.en.bin"), "not-a-real-model");
  return {
    dir,
    cfg: () => ({
      ffmpegPath: "ffmpeg",
      ffprobePath: "ffprobe",
      whisperPath: "whisper-cli",
      model: "base.en",
      modelDir: dir,
    }),
  };
}

const post = (url: string, body: unknown): Promise<Response> =>
  fetch(`${url}/api/retranscribe-range`, { method: "POST", body: JSON.stringify(body) });

let release: () => void = () => {};

describe("POST /api/retranscribe-range (stamps-only splice)", () => {
  /**
   * A workdir with the two files the endpoint reads, plus a fake model file
   * so the existence check passes. `audio.wav` and the model are content-free
   * on purpose: BOTH shell-outs are injected below, so nothing here ever runs
   * ffmpeg or whisper (the `generateThumbnail` seam rule).
   */

  it("re-stamps the range, writes transcript.json atomically and returns the mapping", async () => {
    const { dir, cfg } = await retranscribeWorkdir([
      { text: "intro", start: 0, end: 1 },
      { text: "could", start: 4, end: 4.5 },
      { text: "read", start: 4.5, end: 5 },
      { text: "outro", start: 9, end: 9.5 },
    ]);
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      sliceAudio: async () => {},
      // Clip-relative stamps, as whisper.cpp emits them for a slice.
      runWhisper: async () => ({
        language: "en",
        words: [
          { text: "could", start: 1.5, end: 2 },
          { text: "read", start: 2, end: 2.4 },
        ],
      }),
    });
    close = server.close;
    const body = await (await post(server.url, { srcIn: 3, srcOut: 6 })).json();
    expect(body.ok).toBe(true);
    const written = JSON.parse(await readFile(join(dir, "transcript.json"), "utf8"));
    // Same words, same count — the whole doctrine — at the stamps the fresh
    // decode heard, offset by the slice's own source start (3s).
    expect(written.words.map((w: { text: string }) => w.text)).toEqual([
      "intro",
      "could",
      "read",
      "outro",
    ]);
    expect(written.words[1]).toEqual({ text: "could", start: 4.5, end: 5 });
    expect(written.words[2]).toEqual({ text: "read", start: 5, end: 5.4 });
    expect(body.mapping).toEqual([
      { fromMs: 4000, toMs: 4500 },
      { fromMs: 4500, toMs: 5000 },
    ]);
    // Words outside the range are untouched, and the scratch files are gone.
    expect(written.words[0]).toEqual({ text: "intro", start: 0, end: 1 });
    expect(existsSync(join(dir, "whisper-range.wav"))).toBe(false);
    expect(existsSync(join(dir, "transcript.json.tmp"))).toBe(false);
  });

  it("reports every moved anchor at the caption key's millisecond", async () => {
    const { dir, cfg } = await retranscribeWorkdir([
      { text: "could", start: 4, end: 4.5 },
      { text: "read", start: 4.5, end: 5 },
    ]);
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      sliceAudio: async () => {},
      runWhisper: async () => ({
        language: "en",
        words: [
          { text: "could", start: 1.25, end: 1.75 },
          { text: "read", start: 1.75, end: 2.25 },
        ],
      }),
    });
    close = server.close;
    const body = await (await post(server.url, { srcIn: 3, srcOut: 6 })).json();
    expect(body.mapping).toEqual([
      { fromMs: 4000, toMs: 4250 },
      { fromMs: 4500, toMs: 4750 },
    ]);
  });

  it("NEVER touches overrides.json — the doc is client-owned", async () => {
    const { dir, cfg } = await retranscribeWorkdir([{ text: "could", start: 4, end: 4.5 }]);
    const overrides = join(dir, "overrides.json");
    await writeFile(
      overrides,
      JSON.stringify({ captions: { w4000: { text: "x", was: "could" } } }),
    );
    const before = { mtime: statSync(overrides).mtimeMs, text: await readFile(overrides, "utf8") };
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      sliceAudio: async () => {},
      runWhisper: async () => ({
        language: "en",
        words: [{ text: "could", start: 1.4, end: 1.9 }],
      }),
    });
    close = server.close;
    expect((await (await post(server.url, { srcIn: 3, srcOut: 6 })).json()).ok).toBe(true);
    expect(await readFile(overrides, "utf8")).toBe(before.text);
    expect(statSync(overrides).mtimeMs).toBe(before.mtime);
  });

  it("409s a second decode while one is running", async () => {
    const { dir, cfg } = await retranscribeWorkdir([{ text: "could", start: 4, end: 4.5 }]);
    const blocked = new Promise<void>((r) => (release = r));
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      sliceAudio: async () => {},
      runWhisper: async () => {
        await blocked;
        return { language: "en", words: [{ text: "could", start: 1, end: 1.5 }] };
      },
    });
    close = server.close;
    const first = post(server.url, { srcIn: 3, srcOut: 6 });
    // Give the first request time to reach the whisper stub before racing it.
    await new Promise((r) => setTimeout(r, 50));
    expect((await post(server.url, { srcIn: 3, srcOut: 6 })).status).toBe(409);
    release();
    expect((await first).status).toBe(200);
  });

  it("answers {ok:false} with the setup hint when the model is missing", async () => {
    const { dir, cfg } = await retranscribeWorkdir([{ text: "could", start: 4, end: 4.5 }]);
    await unlink(join(dir, "ggml-base.en.bin"));
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS, loadCfg: cfg });
    close = server.close;
    const res = await post(server.url, { srcIn: 3, srcOut: 6 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error).toContain("clipyk setup");
  });

  it("answers {ok:false} with the doctor hint when whisper is not configured", async () => {
    const { dir } = await retranscribeWorkdir([{ text: "could", start: 4, end: 4.5 }]);
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await post(server.url, { srcIn: 3, srcOut: 6 })).json();
    expect(body.ok).toBe(false);
    expect(body.error).toContain("clipyk doctor");
  });

  it("answers {ok:false} when the decode itself fails, leaving transcript.json alone", async () => {
    const { dir, cfg } = await retranscribeWorkdir([{ text: "could", start: 4, end: 4.5 }]);
    const before = await readFile(join(dir, "transcript.json"), "utf8");
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      sliceAudio: async () => {},
      runWhisper: async () => {
        throw new Error("spawn whisper-cli ENOENT");
      },
    });
    close = server.close;
    const body = await (await post(server.url, { srcIn: 3, srcOut: 6 })).json();
    expect(body.ok).toBe(false);
    expect(body.error).toContain("ENOENT");
    expect(await readFile(join(dir, "transcript.json"), "utf8")).toBe(before);
  });

  it("succeeds with an empty mapping when no word lies wholly inside the range", async () => {
    const { dir, cfg } = await retranscribeWorkdir([{ text: "could", start: 40, end: 40.5 }]);
    const whisper =
      vi.fn<
        () => Promise<{ language: string; words: { text: string; start: number; end: number }[] }>
      >();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      sliceAudio: async () => {},
      runWhisper: whisper,
    });
    close = server.close;
    const body = await (await post(server.url, { srcIn: 3, srcOut: 6 })).json();
    expect(body).toMatchObject({ ok: true, mapping: [] });
    expect(whisper).not.toHaveBeenCalled();
  });

  // The remote backend (2026-09-01 weak-CPU field report): with a whisperUrl
  // configured the span goes to an OpenAI-compatible server, and the machine
  // that needs that most is the one with no whisper.cpp and no model at all.
  it("remote configured → the span goes to transcribeRemote, with no model on disk", async () => {
    const { dir, cfg } = await retranscribeWorkdir([{ text: "could", start: 4, end: 4.5 }]);
    // The whole local install is gone: no model file, no whisper binary
    // configured. A remote run must not care.
    await unlink(join(dir, "ggml-base.en.bin"));
    const whisper =
      vi.fn<
        () => Promise<{ language: string; words: { text: string; start: number; end: number }[] }>
      >();
    const remote = vi.fn<
      (
        audioPath: string,
        opts: { language?: string; prompt?: string },
      ) => Promise<{ language: string; words: { text: string; start: number; end: number }[] }>
    >(async (_audioPath, _opts) => ({
      language: "en",
      words: [{ text: "could", start: 1.4, end: 1.9 }],
    }));
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({
        ...cfg(),
        whisperPath: undefined,
        whisperUrl: "https://api.groq.com/openai/v1",
        // The dictionary/language rules are shared with the local path, so
        // the bias must still reach the provider.
        language: "ur",
        dictionary: ["clipyk"],
      }),
      sliceAudio: async () => {},
      runWhisper: whisper,
      transcribeRemote: remote,
    });
    close = server.close;
    const body = await (await post(server.url, { srcIn: 3, srcOut: 6 })).json();
    expect(body.ok).toBe(true);
    expect(whisper).not.toHaveBeenCalled();
    expect(remote).toHaveBeenCalledTimes(1);
    // The span wav is uploaded AS IS — no opus sidecar for a few seconds of
    // audio — with the same language and dictionary prompt local would use.
    expect(remote.mock.calls[0]![0]).toBe(join(dir, "whisper-range.wav"));
    expect(remote.mock.calls[0]![1]).toMatchObject({ language: "ur" });
    expect(String(remote.mock.calls[0]![1].prompt)).toContain("clipyk");
    const written = JSON.parse(await readFile(join(dir, "transcript.json"), "utf8"));
    expect(written.words[0]).toEqual({ text: "could", start: 4.4, end: 4.9 });
  });

  it("a remote failure stays 200 {ok:false} with the hint the panel shows", async () => {
    const { dir, cfg } = await retranscribeWorkdir([{ text: "could", start: 4, end: 4.5 }]);
    const before = await readFile(join(dir, "transcript.json"), "utf8");
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({ ...cfg(), whisperUrl: "https://api.groq.com/openai/v1" }),
      sliceAudio: async () => {},
      transcribeRemote: async () => {
        throw new Error(
          "remote transcription POST https://api.groq.com/openai/v1/audio/transcriptions failed: 401 — the server rejected CLIPYK_WHISPER_API_KEY",
        );
      },
    });
    close = server.close;
    const res = await post(server.url, { srcIn: 3, srcOut: 6 });
    // A dead 500 would leave the panel with nothing to say (the cover
    // regenerate posture) — and the old stamps must survive.
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error).toContain("CLIPYK_WHISPER_API_KEY");
    expect(await readFile(join(dir, "transcript.json"), "utf8")).toBe(before);
  });

  it("remote configured but no ffmpeg → the doctor hint, since the span is still sliced locally", async () => {
    const { dir } = await retranscribeWorkdir([{ text: "could", start: 4, end: 4.5 }]);
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({ whisperUrl: "https://api.groq.com/openai/v1" }),
    });
    close = server.close;
    const body = await (await post(server.url, { srcIn: 3, srcOut: 6 })).json();
    expect(body.ok).toBe(false);
    expect(body.error).toContain("clipyk doctor");
  });

  it("400s an inverted or negative range, and 409s with no workdir open", async () => {
    const { dir, cfg } = await retranscribeWorkdir([{ text: "could", start: 4, end: 4.5 }]);
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS, loadCfg: cfg });
    close = server.close;
    expect((await post(server.url, { srcIn: 6, srcOut: 3 })).status).toBe(400);
    expect((await post(server.url, { srcIn: -1, srcOut: 3 })).status).toBe(400);
    const empty = await startEditServer(undefined, { port: 0, recentDir: SHARED_RECENTS });
    expect((await post(empty.url, { srcIn: 0, srcOut: 1 })).status).toBe(409);
    empty.close();
  });
});
