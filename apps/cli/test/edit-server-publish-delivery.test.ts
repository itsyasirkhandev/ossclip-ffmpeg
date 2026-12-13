import { describe, expect, it, afterEach } from "vite-plus/test";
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
      posts: Array<{
        integration: { id: string };
        value: Array<{ image: Array<{ path: string }> }>;
      }>;
    };
    const mediaByIntegration = Object.fromEntries(
      payload.posts.map((p) => [p.integration.id, p.value[0]!.image[0]!.path]),
    );
    expect(mediaByIntegration["a"]).toBe("/up/delivery-default.mp4");
    expect(mediaByIntegration["i"]).toBe("/up/delivery-cap.mp4");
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

  it("grounds the rewrite in what the viewer hears — repaired words, cut retake left out", async () => {
    const dir = await regenWorkdir();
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
      makeLlmProvider: (() => ({
        name: "gemini",
        usage: [],
        async complete(req: { user: string; schema: { parse(v: unknown): unknown } }) {
          users.push(req.user);
          return req.schema.parse({ caption: "use JSON" });
        },
      })) as never,
    });
    close = server.close;
    const res = await post(server.url, {
      network: "linkedin",
      instruction: "shorter",
      currentCaption: "x",
    });
    expect(res.status).toBe(200);
    expect(users[0]).toContain("use JSON rotate keys weekly");
    expect(users[0]).not.toContain("Jason");
    expect(users[0]).not.toContain("the keys");
  });
});
