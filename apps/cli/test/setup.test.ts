import { describe, expect, it } from "vite-plus/test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClipykConfig } from "@clipyk/core";
import { formatPlan, planSetup, type SetupProbes } from "../src/setup/plan";
import { PinnedAssetGoneError, download } from "../src/setup/download";

const CFG: ClipykConfig = {
  ffmpegPath: "ffmpeg",
  ffprobePath: "ffprobe",
  whisperPath: "whisper-cli",
  modelDir: "/home/u/.clipyk/models",
  model: "small.en",
};

const OPTS = { configDir: "/home/u/.clipyk", model: "small.en", force: false, skipLlm: false };

/** Everything present — individual tests break exactly one thing (doctor's pattern). */
const healthy = (over: Partial<SetupProbes> = {}): SetupProbes => ({
  binRuns: async () => true,
  exists: () => true,
  platform: "linux",
  arch: "x64",
  env: { GEMINI_API_KEY: "k" },
  ...over,
});

const byKind = (steps: Awaited<ReturnType<typeof planSetup>>, kind: string) => {
  const hit = steps.find((s) => s.kind === kind);
  if (!hit) throw new Error(`no step ${kind}`);
  return hit;
};

describe("setup planner", () => {
  it("--force re-provisions managed paths but never a user's own absolute path", async () => {
    const forced = { ...OPTS, force: true };
    // Bare name (PATH) — setup may take over.
    const bare = await planSetup(CFG, healthy(), forced);
    expect(byKind(bare, "ffmpeg").status).toBe("download");
    // Managed path — setup owns it. Built with join so the fixture sits
    // under configDir/bin on every platform: isManaged compares against
    // join(configDir, "bin"), whose separators follow the platform.
    const managed = await planSetup(
      {
        ...CFG,
        ffmpegPath: join("/home/u/.clipyk", "bin", "ffmpeg-x/bin/ffmpeg"),
      },
      healthy(),
      forced,
    );
    expect(byKind(managed, "ffmpeg").status).toBe("download");
    // User's own path — hands off, even under --force.
    const custom = await planSetup(
      { ...CFG, ffmpegPath: "/opt/myffmpeg/ffmpeg" },
      healthy(),
      forced,
    );
    expect(byKind(custom, "ffmpeg").status).toBe("satisfied");
  });

  // Remote transcription (2026-09-01 weak-CPU field report): downloading a
  // 466 MB model to run an engine too slow to use is exactly the cliff
  // remote removes — but it is reported with a reason, never skipped silently.
  it("remote configured → the whisper and model steps are satisfied, saying why", async () => {
    const steps = await planSetup(
      { ...CFG, whisperUrl: "https://api.groq.com/openai/v1" },
      healthy({ binRuns: async (b) => b !== "whisper-cli", exists: () => false }),
      OPTS,
    );
    for (const kind of ["whisper", "model"] as const) {
      const step = byKind(steps, kind);
      expect(step.status).toBe("satisfied");
      expect(step.detail).toContain(
        "remote transcription configured (https://api.groq.com/openai/v1)",
      );
      expect(step.detail).toContain("local whisper not needed");
    }
    // Nothing is downloaded for a machine that transcribes remotely.
    expect(formatPlan(steps)).not.toContain("ggml-small.en.bin");
  });
});

const body = (text: string) => new Response(new TextEncoder().encode(text), { status: 200 });

describe("download (resume + integrity)", () => {
  it("fresh download lands, is hash-checked, and .part disappears", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-dl-"));
    const dest = join(dir, "file.bin");
    // sha256 of "hello"
    const sha = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
    await download("https://x/file", dest, { sha256: sha, fetchImpl: async () => body("hello") });
    expect(readFileSync(dest, "utf8")).toBe("hello");
    rmSync(dir, { recursive: true, force: true });
  });

  it("an existing .part resumes with a Range header and appends on 206", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-dl-"));
    const dest = join(dir, "file.bin");
    writeFileSync(`${dest}.part`, "hel");
    let range: string | null = null;
    await download("https://x/file", dest, {
      fetchImpl: async (_url, init) => {
        range = new Headers(init?.headers).get("range");
        return new Response(new TextEncoder().encode("lo"), { status: 206 });
      },
    });
    expect(range).toBe("bytes=3-");
    expect(readFileSync(dest, "utf8")).toBe("hello");
    rmSync(dir, { recursive: true, force: true });
  });

  it("a checksum mismatch removes the partial and throws — never a corrupt install", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-dl-"));
    const dest = join(dir, "file.bin");
    await expect(
      download("https://x/file", dest, {
        sha256: "0".repeat(64),
        fetchImpl: async () => body("evil"),
      }),
    ).rejects.toThrow(/checksum mismatch/);
    expect(() => readFileSync(dest)).toThrow(/ENOENT/);
    expect(() => readFileSync(`${dest}.part`)).toThrow(/ENOENT/);
    rmSync(dir, { recursive: true, force: true });
  });

  /**
   * The HTTP-error branch had no test at all, which is part of why #6 was a
   * dead end rather than a detour: a rotated-away pin and a flaky server read
   * identically to the user (§145).
   */
  it("a 404 is a STALE PIN, typed separately from any other HTTP failure", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-dl-"));
    const dest = join(dir, "file.bin");
    const err = await download("https://x/gone", dest, {
      fetchImpl: async () => new Response(null, { status: 404 }),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PinnedAssetGoneError);
    // The message must say whose fault it is, or the user goes hunting their
    // own network for a bug that is in this repo's manifest.
    expect((err as Error).message).toMatch(/not a problem on your machine/);
    expect((err as Error).message).toContain("https://x/gone");
    rmSync(dir, { recursive: true, force: true });
  });

  it("other HTTP failures keep the generic message — they really might be transient", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clipyk-dl-"));
    const dest = join(dir, "file.bin");
    const err = await download("https://x/file", dest, {
      fetchImpl: async () => new Response(null, { status: 503 }),
    }).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(PinnedAssetGoneError);
    expect((err as Error).message).toMatch(/download failed: HTTP 503/);
    rmSync(dir, { recursive: true, force: true });
  });
});
