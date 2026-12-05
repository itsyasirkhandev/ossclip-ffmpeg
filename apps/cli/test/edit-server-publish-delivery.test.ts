import { existsSync } from "node:fs";
import { describe, expect, it, afterEach } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  FAKE_PROBE as fakeProbe,
  PUBLISH_TEST_CFG as cfg,
  PUBLISH_TEST_ENV as env,
  SHARED_RECENTS,
  fixtureWorkdir,
  jsonRes,
  passthroughDelivery,
  probeVideoStub as probeVideo,
  publishWorkdir,
  startTestEditServer as startEditServer,
} from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

describe("publish endpoints — delivery, caps & progress (2026-08-26)", () => {

  it("POST drops over-cap channels, publishes the rest, and names the dropped in the response", async () => {
    const { dir } = await publishWorkdir();
    const postBodies: string[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async (u, init) => {
        if (String(u).endsWith("/integrations"))
          return jsonRes(200, [
            { id: "t", name: "Ahsan", identifier: "threads" },
            { id: "a", name: "Ahsan", identifier: "linkedin" },
          ]);
        if (String(u).endsWith("/upload")) return jsonRes(200, { id: "m-1", path: "/up/f.mp4" });
        postBodies.push(String((init as { body?: unknown })?.body ?? ""));
        return jsonRes(200, [{ id: "post-1" }]);
      },
      // 320s vs Threads' 300s cap — the 2026-08-29 handoff's exact failure,
      // refused server-side even if a stale panel let the pick through.
      probeVideo: async () => ({ ...fakeProbe, duration: 320 }),
      ensureDelivery: passthroughDelivery,
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["t", "a"] }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.dropped).toEqual([{ id: "t", provider: "threads", name: "Ahsan", capSec: 300 }]);
    // The /posts payload carries ONLY the surviving channel.
    expect(postBodies).toHaveLength(1);
    expect(postBodies[0]).toContain('"a"');
    expect(postBodies[0]).not.toContain('"t"');
  });

  it("POST is 412 when EVERY picked channel is over its cap — nothing encodes, nothing uploads", async () => {
    const { dir } = await publishWorkdir();
    const ensureCalls: string[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async (u) => {
        if (String(u).endsWith("/integrations"))
          return jsonRes(200, [{ id: "t", name: "Ahsan", identifier: "threads" }]);
        throw new Error("nothing past /integrations should be called");
      },
      probeVideo: async () => ({ ...fakeProbe, duration: 320 }),
      ensureDelivery: async (_t, _w, master) => {
        ensureCalls.push(master);
        return { path: master, encoded: false, probe: { ...fakeProbe, duration: 320 } };
      },
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["t"] }),
    });
    const body = await res.json();
    expect(res.status).toBe(412);
    expect(body.dropped).toEqual([{ id: "t", provider: "threads", name: "Ahsan", capSec: 300 }]);
    expect(ensureCalls).toHaveLength(0);
    expect(existsSync(join(dir, "publish-receipt.json"))).toBe(false);
  });

  it("POST uploads the delivery file; delivery:'master' bypasses the encode", async () => {
    const { dir, out } = await publishWorkdir();
    const ensureCalls: string[] = [];
    const deliveryPath = join(dir, "delivery-1920x1080@10000k.mp4");
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async (u) => {
        if (String(u).endsWith("/integrations"))
          return jsonRes(200, [{ id: "a", name: "Ahsan", identifier: "linkedin" }]);
        if (String(u).endsWith("/upload")) return jsonRes(200, { id: "m-1", path: "/up/f.mp4" });
        return jsonRes(200, [{ id: "post-1" }]);
      },
      probeVideo,
      ensureDelivery: async (_t, _w, master) => {
        ensureCalls.push(master);
        // The upload reads the returned path, so the fake must put a real
        // file there — exactly what the real encode would have done.
        await writeFile(deliveryPath, "delivery");
        return { path: deliveryPath, encoded: true, probe: fakeProbe };
      },
    });
    close = server.close;
    const auto = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a"] }),
    });
    expect(auto.status).toBe(200);
    expect(ensureCalls).toEqual([out]);

    const master = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a"], delivery: "master", force: true }),
    });
    expect(master.status).toBe(200);
    // Still one call — master mode never touched the encode path.
    expect(ensureCalls).toEqual([out]);
  });

  it("POST gives a size-capped platform its own encode and maps each post to its media", async () => {
    const { dir } = await publishWorkdir();
    const ensureCaps: Array<number | undefined> = [];
    const postBodies: string[] = [];
    let uploadN = 0;
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async (u, init) => {
        if (String(u).endsWith("/integrations"))
          return jsonRes(200, [
            { id: "a", name: "Ahsan", identifier: "linkedin" },
            { id: "i", name: "codewithahsan", identifier: "instagram" },
          ]);
        if (String(u).endsWith("/upload")) {
          // Echo the uploaded file's name back as the media path so the
          // /posts payload says exactly which file each post carries.
          const file = (init as { body?: FormData }).body?.get("file") as File;
          return jsonRes(200, { id: `m-${++uploadN}`, path: `/up/${file.name}` });
        }
        postBodies.push(String((init as { body?: unknown })?.body ?? ""));
        return jsonRes(200, [{ id: "post-1" }]);
      },
      probeVideo,
      ensureDelivery: async (_t, _w, _master, o = {}) => {
        ensureCaps.push(o.sizeCapBytes);
        const name = o.sizeCapBytes !== undefined ? "delivery-cap.mp4" : "delivery-default.mp4";
        const p = join(dir, name);
        // The upload streams the returned path — the fake must put a real
        // file there, exactly what the real encode would have done.
        await writeFile(p, name);
        return { path: p, encoded: true, probe: fakeProbe };
      },
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a", "i"] }),
    });
    expect(res.status).toBe(200);
    // One encode per distinct cap group: the default, then instagram's.
    expect(ensureCaps).toEqual([undefined, 95_000_000]);
    const payload = JSON.parse(postBodies[0]!) as {
      posts: Array<{ integration: { id: string }; value: Array<{ image: Array<{ path: string }> }> }>;
    };
    const mediaByIntegration = Object.fromEntries(
      payload.posts.map((p) => [p.integration.id, p.value[0]!.image[0]!.path]),
    );
    expect(mediaByIntegration["a"]).toBe("/up/delivery-default.mp4");
    expect(mediaByIntegration["i"]).toBe("/up/delivery-cap.mp4");
  });

  it("POST drops a size-unattainable channel with a reason, before any encode buys it", async () => {
    const { dir } = await publishWorkdir();
    const ensureCaps: Array<number | undefined> = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async (u) => {
        if (String(u).endsWith("/integrations"))
          return jsonRes(200, [
            { id: "a", name: "Ahsan", identifier: "linkedin" },
            { id: "i", name: "codewithahsan", identifier: "instagram" },
          ]);
        if (String(u).endsWith("/upload")) return jsonRes(200, { id: "m-1", path: "/up/f.mp4" });
        return jsonRes(200, [{ id: "post-1" }]);
      },
      // A 4K master (so an encode is unavoidable — a tiny in-spec master
      // would null-skip the cap) at 800s: under instagram's 900s duration
      // cap, but its 95MB size cap fits only ~730 kbps — below the 1000 kbps
      // quality floor.
      probeVideo: async () => ({ ...fakeProbe, width: 3840, height: 2160, duration: 800 }),
      ensureDelivery: async (_t, _w, master, o = {}) => {
        ensureCaps.push(o.sizeCapBytes);
        return { path: master, encoded: false, probe: { ...fakeProbe, duration: 800 } };
      },
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a", "i"] }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    // Additive `reason`/`sizeCapBytes` fields — duration drops keep their
    // original shape, so an older panel reading `dropped` still works.
    expect(body.dropped).toEqual([
      {
        id: "i",
        provider: "instagram",
        name: "codewithahsan",
        sizeCapBytes: 95_000_000,
        reason: "size",
      },
    ]);
    // Only the default encode ran — the dropped group never bought one.
    expect(ensureCaps).toEqual([undefined]);

    // Every pick size-unattainable → 412, and still no capped encode.
    const all = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["i"], force: true }),
    });
    expect(all.status).toBe(412);
    expect((await all.json()).error).toMatch(/size cap is unattainable/);
    expect(ensureCaps).toEqual([undefined]);
  });

  it("GET /api/publish/progress tracks the in-flight POST: null → encoding pct/eta → uploading → null", async () => {
    const { dir } = await publishWorkdir();
    // Both phases held open on deferreds so the poll can observe them —
    // the suite's stubbed-slow pattern (the fake fires onProgress like the
    // real encode's -progress stream would, then blocks until released).
    let releaseEncode: () => void = () => {};
    let releaseUpload: () => void = () => {};
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async (u) => {
        if (String(u).endsWith("/integrations"))
          return jsonRes(200, [{ id: "a", name: "Ahsan", identifier: "linkedin" }]);
        if (String(u).endsWith("/upload")) {
          await new Promise<void>((r) => (releaseUpload = r));
          return jsonRes(200, { id: "m-1", path: "/up/f.mp4" });
        }
        return jsonRes(200, [{ id: "post-1" }]);
      },
      probeVideo,
      ensureDelivery: async (_t, _w, masterPath, o = {}) => {
        // 30s of a 60s master at 2x realtime → pct 50, eta (60-30)/2 = 15.
        o.onProgress?.({ outTimeSec: 30, speed: 2 });
        await new Promise<void>((r) => (releaseEncode = r));
        return { path: masterPath, encoded: true, probe: fakeProbe };
      },
    });
    close = server.close;
    const getProgress = async (): Promise<{
      progress: { phase: string; pct: number | null; etaSec: number | null; speed: number | null } | null;
    }> => (await fetch(`${server.url}/api/publish/progress`)).json();
    const until = async (pred: () => Promise<boolean>): Promise<void> => {
      for (let i = 0; i < 200 && !(await pred()); i++) {
        await new Promise((r) => setTimeout(r, 5));
      }
    };

    // Idle: 200 with an explicit null, never a 404 the panel would misread.
    expect(await getProgress()).toEqual({ progress: null });

    const posting = fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a"] }),
    });
    await until(async () => (await getProgress()).progress?.pct === 50);
    expect((await getProgress()).progress).toEqual({
      phase: "encoding",
      pct: 50,
      etaSec: 15,
      speed: 2,
      // The fake never fired onStart (a cache-hit-shaped encode), so no file
      // name to show — null, not a stale one from a previous publish.
      file: null,
    });

    releaseEncode();
    await until(async () => (await getProgress()).progress?.phase === "uploading");
    // No upload ETA to measure — the phase alone is the signal.
    expect((await getProgress()).progress).toEqual({
      phase: "uploading",
      pct: null,
      etaSec: null,
      speed: null,
      file: null,
    });

    releaseUpload();
    expect((await posting).status).toBe(200);
    // The finally reset: a finished publish leaves nothing behind.
    expect(await getProgress()).toEqual({ progress: null });
  });
});


describe("publish caption regenerate (2026-08-29)", () => {
  const noCfg = (): Record<string, never> => ({});

  /** A tiny LlmProvider whose answer is scripted — the FakeProvider shape
   * from core's caption-regen tests, here so the endpoint's whole path runs
   * without a model. */
  const fakeProvider = (
    answer: () => Promise<string>,
  ): import("@ossclip/core").LlmProvider & { usage: import("@ossclip/core").LlmUsage[] } => {
    const usage: import("@ossclip/core").LlmUsage[] = [];
    return {
      name: "gemini",
      usage,
      async complete(req) {
        const caption = await answer();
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
        return req.schema.parse({ caption });
      },
    };
  };

  /** transcript.json + a usage.json whose last calling run names gemini —
   * the provider resolution's first rung, so the hermetic `publishEnv: {}`
   * (no keys, no bins) still resolves. */
  async function regenWorkdir(): Promise<string> {
    const dir = await fixtureWorkdir();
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

  const post = (url: string, body: unknown): Promise<Response> =>
    fetch(`${url}/api/publish/regenerate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("happy path: the usage-log provider is asked, the caption + spend line + notes ride back, the spend persists", async () => {
    const dir = await regenWorkdir();
    const asked: string[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
      makeLlmProvider: ((name: string) => {
        asked.push(name);
        return fakeProvider(async () => "imagine fifty teams applied");
      }) as never,
    });
    close = server.close;
    const res = await post(server.url, {
      network: "linkedin",
      instruction: "the 50 teams figure was an example, not a fact",
      currentCaption: "50 teams applied.",
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.caption).toBe("imagine fifty teams applied");
    // The spend line, produce's own spelling.
    expect(body.usage).toContain("▸ llm: 1 calls");
    // Every token grounded — no advisory notes.
    expect(body.notes).toEqual([]);
    expect(asked).toEqual(["gemini"]);
    // The spend survives the session: a second run appended to usage.json.
    const log = JSON.parse(await readFile(join(dir, "usage.json"), "utf8"));
    expect(log.runs).toHaveLength(2);
    expect(log.runs[1].records[0].schemaName).toBe("caption_regen");
  });

  it("an ungrounded token in the rewrite rides back as an advisory note, never a block", async () => {
    const dir = await regenWorkdir();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
      makeLlmProvider: (() => fakeProvider(async () => "REVENUE up for teams")) as never,
    });
    close = server.close;
    const body = await (
      await post(server.url, { network: "x", instruction: "shorter", currentCaption: "c" })
    ).json();
    expect(body.ok).toBe(true);
    expect(body.notes).toEqual(['⚠ grounding: "revenue" — not in the take']);
  });

  it("412 with no transcript in the workdir — nothing to ground a rewrite against", async () => {
    const dir = await fixtureWorkdir();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
      makeLlmProvider: (() => fakeProvider(async () => "x")) as never,
    });
    close = server.close;
    const res = await post(server.url, { network: "x", instruction: "i", currentCaption: "c" });
    expect(res.status).toBe(412);
    expect((await res.json()).error).toContain("no transcript");
  });

  it("412 when no provider is resolvable — the actionable sentence, never a doomed call", async () => {
    const dir = await fixtureWorkdir();
    // A transcript but NO usage.json, no command.json pin, and an empty env.
    await writeFile(
      join(dir, "transcript.json"),
      JSON.stringify({ language: "en", words: [{ text: "hello", start: 0, end: 0.4 }] }),
    );
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
    });
    close = server.close;
    const res = await post(server.url, { network: "x", instruction: "i", currentCaption: "c" });
    expect(res.status).toBe(412);
    expect((await res.json()).error).toContain("GEMINI_API_KEY");
  });

  it("a provider failure is 200/ok:false with the message VERBATIM", async () => {
    const dir = await regenWorkdir();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
      makeLlmProvider: (() =>
        fakeProvider(async () => {
          throw new Error("quota exceeded for gemini-2.5-flash");
        })) as never,
    });
    close = server.close;
    const res = await post(server.url, { network: "x", instruction: "i", currentCaption: "c" });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: false, error: "quota exceeded for gemini-2.5-flash" });
  });

  it("a malformed body is a 400, never a paid call", async () => {
    const dir = await regenWorkdir();
    let called = false;
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
      makeLlmProvider: (() => {
        called = true;
        return fakeProvider(async () => "x");
      }) as never,
    });
    close = server.close;
    // instruction may not be empty — an instructionless rewrite has nothing
    // to apply.
    const res = await post(server.url, { network: "x", instruction: "", currentCaption: "c" });
    expect(res.status).toBe(400);
    expect(called).toBe(false);
  });

  it("409 while a regeneration is already in flight — an LLM call costs money", async () => {
    const dir = await regenWorkdir();
    let release!: () => void;
    const gate = new Promise<string>((r) => (release = () => r("done")));
    let started!: () => void;
    const startedP = new Promise<void>((r) => (started = r));
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: noCfg,
      publishEnv: {},
      makeLlmProvider: (() =>
        fakeProvider(() => {
          started();
          return gate;
        })) as never,
    });
    close = server.close;
    const args = { network: "x", instruction: "i", currentCaption: "c" };
    const first = post(server.url, args);
    // Deterministic, not a sleep: the second request goes out only once the
    // first is provably inside the provider call.
    await startedP;
    const second = await post(server.url, args);
    expect(second.status).toBe(409);
    release();
    expect(((await (await first).json()) as { ok: boolean }).ok).toBe(true);
  });
});

