import { describe, expect, it, afterEach, vi } from "vite-plus/test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type GenerateThumbnailImageOptions } from "@ossclip/core";
import {
  SHARED_RECENTS,
  fixtureWorkdir,
  startTestEditServer as startEditServer,
} from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

describe("AI thumbnail endpoints (2026-08-17)", () => {
  // EVERY server here injects `loadCfg: () => ({})` — the panel's config
  // fallback must never read the runner's real ~/.ossclip/config.json (the
  // SHARED_RECENTS rule applied to reads).
  const noCfg = (): Record<string, never> => ({});
  afterEach(() => vi.unstubAllEnvs());

  /** A workdir whose command.json pins --youtube + a portrait that exists,
   * plus a recorded out — the fully-configured baseline. */
  async function thumbnailWorkdir(): Promise<{ dir: string; portrait: string; out: string }> {
    const dir = await fixtureWorkdir();
    const portrait = join(dir, "portrait.png");
    await writeFile(portrait, "not-a-real-png");
    const out = join(dir, "final.mp4");
    await writeFile(
      join(dir, "command.json"),
      JSON.stringify({
        execPath: process.execPath,
        execArgv: [],
        script: join(dir, "recorded.cjs"),
        args: ["produce", "in.mp4", "--youtube", "--portrait", portrait],
        cwd: dir,
        out,
      }),
    );
    return { dir, portrait, out };
  }

  it("regenerate: persists the approved concept, writes the cache and <out>.thumbnail.png", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const { dir } = await thumbnailWorkdir();
    const calls: GenerateThumbnailImageOptions[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      generateThumbnail: async (o) => {
        calls.push(o);
        return new Uint8Array([137, 80, 78, 71]);
      },
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/thumbnail/regenerate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        concept: {
          scene: "a glowing terminal",
          overlayText: "AGENTS EXPLAINED",
          styleNotes: "dark blue",
        },
      }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.imageUrl).toMatch(/^\/api\/thumbnail\/image\?ts=\d+$/);
    // The approval-file contract: the edit is on disk for future CLI replays.
    const approved = JSON.parse(
      await readFile(join(dir, "thumbnail-concept-approved.json"), "utf8"),
    );
    expect(approved.overlayText).toBe("AGENTS EXPLAINED");
    // The generate call carried the key, the portrait bytes and the concept.
    expect(calls).toHaveLength(1);
    expect(calls[0]!.apiKey).toBe("test-key");
    expect(calls[0]!.prompt).toContain("AGENTS EXPLAINED");
    expect(calls[0]!.portrait).toEqual({
      data: Buffer.from("not-a-real-png").toString("base64"),
      mimeType: "image/png",
    });
    // Destination copy beside the recorded out.
    const dest = join(dir, "final.thumbnail.png");
    expect(existsSync(dest)).toBe(true);
    expect([...(await readFile(dest))]).toEqual([137, 80, 78, 71]);
    // The image endpoint serves it, no-store.
    const img = await fetch(`${server.url}/api/thumbnail/image`);
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect(img.headers.get("cache-control")).toBe("no-store");
    expect([...new Uint8Array(await img.arrayBuffer())]).toEqual([137, 80, 78, 71]);
    // And the panel state now reports it.
    const state = await (await fetch(`${server.url}/api/thumbnail`)).json();
    expect(state.status).toBe("ready");
    expect(state.imageUrl).toMatch(/^\/api\/thumbnail\/image\?ts=\d+$/);
  });

  it("409 while a generation is already in flight — an image call costs money", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const { dir } = await thumbnailWorkdir();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const startedP = new Promise<void>((r) => (started = r));
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      generateThumbnail: async () => {
        started();
        await gate;
        return new Uint8Array([1]);
      },
    });
    close = server.close;
    const conceptBody = JSON.stringify({
      concept: { scene: "s", overlayText: "GO", styleNotes: "n" },
    });
    const first = fetch(`${server.url}/api/thumbnail/regenerate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: conceptBody,
    });
    // Deterministic, not a sleep: the second request goes out only once the
    // first is provably inside the generate call.
    await startedP;
    const second = await fetch(`${server.url}/api/thumbnail/regenerate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: conceptBody,
    });
    expect(second.status).toBe(409);
    release();
    expect(((await (await first).json()) as { ok: boolean }).ok).toBe(true);
  });
});

describe("portrait override endpoints (editor face swap, 2026-08-17)", () => {
  const noCfg = (): Record<string, never> => ({});
  afterEach(() => vi.unstubAllEnvs());

  /** thumbnailWorkdir's shape, restated: a pinned --youtube + --portrait
   * baseline the override must OUTRANK. */
  async function portraitWorkdir(): Promise<{ dir: string; portrait: string }> {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-edit-"));
    await writeFile(
      join(dir, "render-props.json"),
      JSON.stringify({ videoFileName: "clip.mp4", sceneCues: [], captionLines: [], spans: [] }),
    );
    const portrait = join(dir, "portrait.png");
    await writeFile(portrait, "default-face-bytes");
    await writeFile(
      join(dir, "command.json"),
      JSON.stringify({
        execPath: process.execPath,
        execArgv: [],
        script: join(dir, "recorded.cjs"),
        args: ["produce", "in.mp4", "--youtube", "--portrait", portrait],
        cwd: dir,
        out: join(dir, "final.mp4"),
      }),
    );
    return { dir, portrait };
  }

  const serve = async (
    dir: string,
    generateThumbnail?: (o: GenerateThumbnailImageOptions) => Promise<Uint8Array>,
  ) => {
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      ...(generateThumbnail ? { generateThumbnail } : {}),
    });
    close = server.close;
    return server;
  };

  it("POST swaps the face: override wins the GET, feeds portrait-image AND the regenerate", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const { dir } = await portraitWorkdir();
    const calls: GenerateThumbnailImageOptions[] = [];
    const server = await serve(dir, async (o) => {
      calls.push(o);
      return new Uint8Array([1]);
    });
    const res = await fetch(`${server.url}/api/thumbnail/portrait`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        data: Buffer.from("swapped-face-bytes").toString("base64"),
        mimeType: "image/jpeg",
      }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.portrait.source).toBe("override");
    // image/jpeg lands as .jpg — portraitExtensionForMime's tiebreak.
    const override = join(dir, "portrait-override.jpg");
    expect(await readFile(override, "utf8")).toBe("swapped-face-bytes");
    // No stray .tmp left behind by the atomic write.
    expect(existsSync(`${override}.tmp`)).toBe(false);
    // The GET now reports the override, and portrait-image serves ITS bytes.
    const state = await (await fetch(`${server.url}/api/thumbnail`)).json();
    expect(state.portrait.source).toBe("override");
    const img = await fetch(`${server.url}${state.portrait.url}`);
    expect(img.headers.get("content-type")).toBe("image/jpeg");
    expect(Buffer.from(await img.arrayBuffer()).toString()).toBe("swapped-face-bytes");
    // A regenerate prompts with the SWAPPED face, not the pinned one — and
    // since thumbnailImageCacheName keys on the portrait BYTES' sha1, the
    // swap misses the old cache naturally.
    const regen = await fetch(`${server.url}/api/thumbnail/regenerate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ concept: { scene: "s", overlayText: "GO", styleNotes: "n" } }),
    });
    expect(((await regen.json()) as { ok: boolean }).ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.portrait).toEqual({
      data: Buffer.from("swapped-face-bytes").toString("base64"),
      mimeType: "image/jpeg",
    });
  });

  it("one override, ever: a new upload with a different type removes the old extension", async () => {
    const { dir } = await portraitWorkdir();
    const server = await serve(dir);
    const post = (mimeType: string): Promise<Response> =>
      fetch(`${server.url}/api/thumbnail/portrait`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: Buffer.from("x").toString("base64"), mimeType }),
      });
    expect((await post("image/png")).status).toBe(200);
    expect(existsSync(join(dir, "portrait-override.png"))).toBe(true);
    expect((await post("image/webp")).status).toBe(200);
    expect(existsSync(join(dir, "portrait-override.png"))).toBe(false);
    expect(existsSync(join(dir, "portrait-override.webp"))).toBe(true);
  });
});
