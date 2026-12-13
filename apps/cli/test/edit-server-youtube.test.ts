import { describe, expect, it, afterEach } from "vite-plus/test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { YOUTUBE_APPROVED_BASENAME } from "@ossclip/core";
import {
  CLIP_CONTENT,
  SHARED_RECENTS,
  fixtureWorkdir,
  startTestEditServer as startEditServer,
} from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

describe("YouTube SEO pack endpoints (2026-08-17)", () => {
  const validPack = {
    titles: ["How agents actually work", "5 agent mistakes", "Agents in 8 minutes"],
    description: "The one agent pattern nobody explains.\n\n#agents",
    hashtags: ["#agents", "#llm"],
    tags: ["ai agents", "llm tutorial"],
  };

  /** A workdir with a recorded out, so the markdown has somewhere to land. */
  async function youtubeWorkdir(): Promise<{ dir: string; out: string }> {
    const dir = await fixtureWorkdir();
    const out = join(dir, "final.mp4");
    await writeFile(
      join(dir, "command.json"),
      JSON.stringify({
        execPath: process.execPath,
        execArgv: [],
        script: join(dir, "recorded.cjs"),
        args: ["produce", "in.mp4", "--youtube"],
        cwd: dir,
        out,
      }),
    );
    return { dir, out };
  }

  it("409 with no workdir open, like every workdir endpoint", async () => {
    const server = await startEditServer(undefined, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    expect((await fetch(`${server.url}/api/youtube`)).status).toBe(409);
    expect((await fetch(`${server.url}/api/youtube`, { method: "PUT" })).status).toBe(409);
  });

  it("no pack anywhere: available false, reason no-pack — the run never generated metadata", async () => {
    const dir = await fixtureWorkdir();
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/youtube`)).json();
    expect(body).toEqual({ available: false, reason: "no-pack", pack: null, mdPath: null });
  });

  it("the approved file outranks a NEWER cache — the approval is the user's decision", async () => {
    const { dir, out } = await youtubeWorkdir();
    const approved = { ...validPack, titles: ["edited", "by the", "user"] };
    await writeFile(join(dir, "youtube-pack-approved.json"), JSON.stringify(approved));
    // Written AFTER the approved file, so it is the newer of the two by
    // mtime — the approved file must still win on rank, not on recency.
    await writeFile(join(dir, "youtube-aaaaaaaa.json"), JSON.stringify(validPack));
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/youtube`)).json();
    expect(body.available).toBe(true);
    expect(body.pack.titles).toEqual(["edited", "by the", "user"]);
    expect(body.mdPath).toBe(join(dir, "final.youtube.md"));
  });

  it("a corrupt approved file degrades to the cache, never a 500 (read-side leniency)", async () => {
    const { dir } = await youtubeWorkdir();
    await writeFile(join(dir, "youtube-pack-approved.json"), "{not json");
    await writeFile(join(dir, "youtube-aaaaaaaa.json"), JSON.stringify(validPack));
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/youtube`)).json();
    expect(body.available).toBe(true);
    expect(body.pack).toEqual(validPack);
  });

  it("PUT validates, trims tags to the 500 budget, persists the approval and rewrites the markdown", async () => {
    const { dir } = await youtubeWorkdir();
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    // Two tags at the budget plus one over it — the trailing tag must go
    // (trimTagsToLimit drops from the END, relevance order).
    const tags = ["a".repeat(249), "b".repeat(249), "over-budget"];
    const res = await fetch(`${server.url}/api/youtube`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pack: { ...validPack, tags } }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.mdPath).toBe(join(dir, "final.youtube.md"));
    // The approval-file contract: on disk for produce's Y2 block to honor.
    const approved = JSON.parse(await readFile(join(dir, "youtube-pack-approved.json"), "utf8"));
    expect(approved.titles).toEqual(validPack.titles);
    expect(approved.tags).toEqual(tags.slice(0, 2));
    // The paste-ready markdown is rewritten NOW, from the trimmed pack.
    const md = await readFile(join(dir, "final.youtube.md"), "utf8");
    expect(md).toContain("How agents actually work");
    expect(md).not.toContain("over-budget");
    // And the GET reflects the save immediately.
    const state = await (await fetch(`${server.url}/api/youtube`)).json();
    expect(state.pack.tags).toEqual(tags.slice(0, 2));
  });

  it("PUT without a recorded out still saves the approval — mdPath null is the note", async () => {
    const dir = await fixtureWorkdir(); // no command.json at all
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/api/youtube`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pack: validPack }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, mdPath: null });
    expect(existsSync(join(dir, "youtube-pack-approved.json"))).toBe(true);
  });

  it("a malformed pack is a 400, never written", async () => {
    const { dir } = await youtubeWorkdir();
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/api/youtube`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      // Two titles — under the schema's 3-5 bound the UI also enforces.
      body: JSON.stringify({ pack: { ...validPack, titles: ["one", "two"] } }),
    });
    expect(res.status).toBe(400);
    expect(existsSync(join(dir, "youtube-pack-approved.json"))).toBe(false);
  });
});

describe("on-demand youtube pack generate (2026-08-29)", () => {
  const noCfg = (): Record<string, never> => ({});

  /** The full pack the fake model answers with — YoutubePackSchema-valid, so
   * the endpoint's own post-parse guards run on the real path. */
  const answeredPack = {
    titles: ["How agents actually work", "5 agent mistakes", "Agents in 8 minutes"],
    description: "generated description",
    hashtags: ["#agents"],
    tags: [],
    linkedinPost: "generated linkedin post",
  };

  /** The caption-regen suite's fake provider, answering a PACK: the endpoint
   * runs generateYoutubePack, whose schemaName is youtube_pack. */
  const packProvider = (
    answer: () => Promise<Record<string, unknown>>,
  ): import("@ossclip/core").LlmProvider & { usage: import("@ossclip/core").LlmUsage[] } => {
    const usage: import("@ossclip/core").LlmUsage[] = [];
    return {
      name: "gemini",
      usage,
      async complete(req) {
        const pack = await answer();
        usage.push({
          provider: "gemini",
          model: "gemini-2.5-flash",
          schemaName: req.schemaName,
          inputTokens: 1000,
          outputTokens: 100,
          exact: true,
          billed: true,
          ms: 5,
        });
        return req.schema.parse(pack);
      },
    };
  };

  /**
   * A workdir the publish GET can serve (recorded out + final mp4, the
   * publish suite's fixture) but with NO pack — the real portrait-short
   * report: produced without --youtube, publish dead-ends. Transcript +
   * gemini usage.json make the provider resolvable under the hermetic
   * `publishEnv: {}`.
   */
  async function noPackWorkdir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-edit-"));
    await writeFile(
      join(dir, "render-props.json"),
      JSON.stringify({ videoFileName: "clip.mp4", sceneCues: [], captionLines: [], spans: [] }),
    );
    await writeFile(join(dir, "clip.mp4"), CLIP_CONTENT);
    const out = join(dir, "final.mp4");
    await writeFile(out, "rendered");
    await writeFile(
      join(dir, "command.json"),
      JSON.stringify({
        execPath: process.execPath,
        execArgv: [],
        script: join(dir, "recorded.cjs"),
        args: ["produce", "in.mp4"],
        cwd: dir,
        out,
      }),
    );
    await writeFile(
      join(dir, "transcript.json"),
      JSON.stringify({
        language: "en",
        words: "imagine fifty teams applied to your hackathon".split(" ").map((text, i) => ({
          text,
          start: i * 0.5,
          end: i * 0.5 + 0.4,
        })),
      }),
    );
    await writeFile(
      join(dir, "usage.json"),
      JSON.stringify({
        runs: [
          {
            at: "2026-08-28T00:00:00.000Z",
            provider: "gemini",
            models: ["gemini-2.5-flash"],
            cached: false,
            records: [],
            totals: {},
          },
        ],
        records: [],
        totals: {},
      }),
    );
    return dir;
  }

  const generate = (url: string): Promise<Response> =>
    fetch(`${url}/api/youtube/generate`, { method: "POST" });

  const packFiles = async (dir: string): Promise<string[]> =>
    (await readdir(dir)).filter((n) => n.startsWith("youtube-") && n.endsWith(".json"));

  it("happy path: writes a youtube-*.json cache (NEVER the approved file) that GET /api/publish serves captions from", async () => {
    const dir = await noPackWorkdir();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({ postizUrl: "https://p.example.com" }),
      publishEnv: { OSSCLIP_POSTIZ_API_KEY: "sekret" } as NodeJS.ProcessEnv,
      publishFetch: async () =>
        new Response(JSON.stringify([{ id: "a", name: "Ahsan", identifier: "linkedin" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      probeVideo: async () => ({
        duration: 60,
        width: 1080,
        height: 1920,
        fps: 30,
        hasAudio: true,
      }),
      makeLlmProvider: (() => packProvider(async () => answeredPack)) as never,
    });
    close = server.close;
    // The dead-end this endpoint exists to open: no pack yet.
    const before = await (await fetch(`${server.url}/api/publish`)).json();
    expect(before.packAvailable).toBe(false);
    const res = await generate(server.url);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    // The spend line, produce's own spelling.
    expect(body.usage).toContain("▸ llm: 1 calls");
    // One provider-keyed cache, produce's Y2 filename shape — and NOT the
    // approved file: approval stays the user's explicit PUT.
    const files = await packFiles(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^youtube-[0-9a-f]{8}\.json$/);
    expect(existsSync(join(dir, YOUTUBE_APPROVED_BASENAME))).toBe(false);
    // The publish GET now serves the generated captions.
    const after = await (await fetch(`${server.url}/api/publish`)).json();
    expect(after.packAvailable).toBe(true);
    expect(after.integrations[0].caption).toBe("generated linkedin post");
    // The spend survives the session — appended into the workdir's log.
    const log = JSON.parse(await readFile(join(dir, "usage.json"), "utf8"));
    expect(log.runs).toHaveLength(2);
    expect(log.runs[1].records[0].schemaName).toBe("youtube_pack");
  });

  it("412 with no transcript — the pack would be invented metadata", async () => {
    const dir = await noPackWorkdir();
    await unlink(join(dir, "transcript.json"));
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
      makeLlmProvider: (() => packProvider(async () => answeredPack)) as never,
    });
    close = server.close;
    const res = await generate(server.url);
    expect(res.status).toBe(412);
    expect((await res.json()).error).toContain("no transcript");
  });

  it("a provider failure is 200/ok:false with the message VERBATIM, and nothing is cached (§106)", async () => {
    const dir = await noPackWorkdir();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
      makeLlmProvider: (() =>
        packProvider(async () => {
          throw new Error("quota exceeded for gemini-2.5-flash");
        })) as never,
    });
    close = server.close;
    const res = await generate(server.url);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: false, error: "quota exceeded for gemini-2.5-flash" });
    expect(await packFiles(dir)).toEqual([]);
  });

  it("409 while a generation is already in flight — an LLM call costs money", async () => {
    const dir = await noPackWorkdir();
    let release!: () => void;
    const gate = new Promise<Record<string, unknown>>((r) => (release = () => r(answeredPack)));
    let started!: () => void;
    const startedP = new Promise<void>((r) => (started = r));
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
      makeLlmProvider: (() =>
        packProvider(() => {
          started();
          return gate;
        })) as never,
    });
    close = server.close;
    const first = generate(server.url);
    // Deterministic, not a sleep: the second request goes out only once the
    // first is provably inside the provider call.
    await startedP;
    const second = await generate(server.url);
    expect(second.status).toBe(409);
    release();
    expect(((await (await first).json()) as { ok: boolean }).ok).toBe(true);
  });

  it("grounds the pack in what the viewer hears — repaired words, cut retake left out", async () => {
    const dir = await noPackWorkdir();
    const raw = "use Jason rotate the keys rotate keys weekly".split(" ");
    const stamp = (text: string, i: number) => ({ text, start: i * 0.5, end: i * 0.5 + 0.4 });
    await writeFile(
      join(dir, "transcript.json"),
      JSON.stringify({ language: "en", words: raw.map(stamp) }),
    );
    await writeFile(
      join(dir, "production.json"),
      JSON.stringify({
        transcript: { language: "en", words: raw.map(stamp) },
        captionWords: raw.map((t, i) => stamp(t === "Jason" ? "JSON" : t, i)),
      }),
    );
    const props = JSON.parse(await readFile(join(dir, "render-props.json"), "utf8")) as Record<
      string,
      unknown
    >;
    await writeFile(
      join(dir, "render-props.json"),
      JSON.stringify({
        ...props,
        spans: [
          { srcIn: 0, srcOut: 1.0, outIn: 0, outOut: 1.0 },
          { srcIn: 2.5, srcOut: 4.0, outIn: 1.0, outOut: 2.5 },
        ],
      }),
    );
    const users: string[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
      probeVideo: async () => ({
        duration: 60,
        width: 1080,
        height: 1920,
        fps: 30,
        hasAudio: true,
      }),
      makeLlmProvider: (() => ({
        name: "gemini",
        usage: [],
        async complete(req: { user: string; schema: { parse(v: unknown): unknown } }) {
          users.push(req.user);
          return req.schema.parse(answeredPack);
        },
      })) as never,
    });
    close = server.close;
    const res = await generate(server.url);
    expect(res.status).toBe(200);
    expect(users[0]).toContain("use JSON rotate keys weekly");
    expect(users[0]).not.toContain("Jason");
    expect(users[0]).not.toContain("the keys");
  });

  it("a cut saved since the last render already counts — the next render's clock, not the last", async () => {
    const dir = await noPackWorkdir();
    const raw = "use JSON rotate the keys rotate keys weekly".split(" ");
    const stamp = (text: string, i: number) => ({ text, start: i * 0.5, end: i * 0.5 + 0.4 });
    await writeFile(
      join(dir, "production.json"),
      JSON.stringify({
        transcript: { language: "en", words: raw.map(stamp) },
        captionWords: raw.map(stamp),
      }),
    );
    const props = JSON.parse(await readFile(join(dir, "render-props.json"), "utf8")) as Record<
      string,
      unknown
    >;
    await writeFile(
      join(dir, "render-props.json"),
      JSON.stringify({ ...props, spans: [{ srcIn: 0, srcOut: 4.0, outIn: 0, outOut: 4.0 }] }),
    );
    await writeFile(
      join(dir, "overrides.json"),
      JSON.stringify({
        cuts: [{ startSec: 1.0, endSec: 2.5, src: { startSec: 1.0, endSec: 2.5 } }],
      }),
    );
    const users: string[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
      probeVideo: async () => ({
        duration: 60,
        width: 1080,
        height: 1920,
        fps: 30,
        hasAudio: true,
      }),
      makeLlmProvider: (() => ({
        name: "gemini",
        usage: [],
        async complete(req: { user: string; schema: { parse(v: unknown): unknown } }) {
          users.push(req.user);
          return req.schema.parse(answeredPack);
        },
      })) as never,
    });
    close = server.close;
    const res = await generate(server.url);
    expect(res.status).toBe(200);
    expect(users[0]).toContain("use JSON rotate keys weekly");
    expect(users[0]).not.toContain("the keys");
  });
});

/**
 * The SFX palette routes (Phase 3, 2026-08-29): what the swap dropdown offers
 * and what click-to-preview plays.
 *
 * The library is INJECTED (`loadSfx`), so nothing here depends on the bundled
 * pack riding this checkout — nor on whatever the developer keeps in
 * ~/.ossclip/sfx, which the real loader merges in (the `loadCfg` rule applied
 * to the pack loader). The config is injected for the same reason now that the
 * routes read `sfxBundledPack` through it.
 */
