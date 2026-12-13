import { describe, expect, it, afterEach } from "vite-plus/test";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  PUBLISH_TEST_CFG as cfg,
  PUBLISH_TEST_ENV as env,
  SHARED_RECENTS,
  jsonRes,
  passthroughDelivery,
  probeVideoStub as probeVideo,
  publishWorkdir,
  startTestEditServer as startEditServer,
} from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

describe("publish endpoints (2026-08-26)", () => {
  it("unconfigured: GET says so with the fix, POST is 412 — the endpoint exists only once Postiz is set up", async () => {
    const { dir } = await publishWorkdir();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
      publishEnv: {} as NodeJS.ProcessEnv,
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/publish`)).json();
    expect(body.configured).toBe(false);
    expect(body.reason).toContain("postizUrl");
    const post = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a"] }),
    });
    expect(post.status).toBe(412);
  });

  it("a key written to the env file AFTER startup is picked up — no editor restart to finish setup", async () => {
    // 2026-08-27: the panel read `loadConfig()` fresh on every request (so
    // postizUrl was live) but the API key only from the process env, frozen
    // at startup — so configuring publish while the editor was open left it
    // saying "not configured" until a restart, with half the config live and
    // half stale. `OSSCLIP_ENV_FILE` is the documented first source, so this
    // drives the real mechanism rather than poking process.env.
    const { dir } = await publishWorkdir();
    const envFile = join(dir, "late.env");
    const saved = process.env.OSSCLIP_ENV_FILE;
    const savedKey = process.env.OSSCLIP_POSTIZ_API_KEY;
    delete process.env.OSSCLIP_POSTIZ_API_KEY;
    process.env.OSSCLIP_ENV_FILE = envFile;
    try {
      const server = await startEditServer(dir, {
        port: 0,
        recentDir: SHARED_RECENTS,
        loadCfg: () => ({ postizUrl: "https://p.example.com" }),
        publishFetch: async () => new Response("[]", { status: 200 }),
        probeVideo,
      });
      close = server.close;
      // The key arrives AFTER the server is already listening.
      await writeFile(envFile, "OSSCLIP_POSTIZ_API_KEY=late-key\n");
      const body = await (await fetch(`${server.url}/api/publish`)).json();
      expect(body.configured).toBe(true);
    } finally {
      if (saved === undefined) delete process.env.OSSCLIP_ENV_FILE;
      else process.env.OSSCLIP_ENV_FILE = saved;
      if (savedKey === undefined) delete process.env.OSSCLIP_POSTIZ_API_KEY;
      else process.env.OSSCLIP_POSTIZ_API_KEY = savedKey;
    }
  });

  it("GET lists integrations with the caption the publish WOULD use — the API key never reaches the browser", async () => {
    const { dir } = await publishWorkdir();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async () =>
        jsonRes(200, [
          { id: "a", name: "Ahsan", identifier: "linkedin" },
          { id: "t", name: "Ahsan", identifier: "threads" },
          { id: "i", name: "codewithahsan", identifier: "instagram" },
        ]),
      probeVideo,
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/publish`)).json();
    expect(body).toMatchObject({
      configured: true,
      reachable: true,
      packAvailable: true,
      outPathExists: true,
      // The pre-flight duration the panel grays out over-cap channels with.
      durationSec: 60,
      receipt: null,
    });
    expect(body.integrations[0]).toEqual({
      id: "a",
      provider: "linkedin",
      name: "Ahsan",
      caption: "authored linkedin post",
      // No LinkedIn duration cap — null means unlimited, and the panel
      // must not gray a channel out on a guess.
      durationCapSec: null,
      // Same posture for the byte ceiling: null means uncapped.
      sizeCapBytes: null,
    });
    // Threads' caption is DERIVED (no authored one in the pack) — this test
    // pins only the cap riding along, captions have their own tests.
    expect(body.integrations[1]).toMatchObject({
      id: "t",
      provider: "threads",
      durationCapSec: 300,
    });
    // Instagram carries BOTH caps — the panel can say why its upload will be
    // a smaller file.
    expect(body.integrations[2]).toMatchObject({
      id: "i",
      provider: "instagram",
      durationCapSec: 900,
      sizeCapBytes: 95_000_000,
    });
    expect(JSON.stringify(body)).not.toContain("sekret");
  });

  it("an unreachable Postiz is a labeled state, not a 500 — the panel renders the hint", async () => {
    const { dir } = await publishWorkdir();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async () => {
        throw new Error("ECONNREFUSED");
      },
      probeVideo,
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/publish`)).json();
    expect(body.configured).toBe(true);
    expect(body.reachable).toBe(false);
  });

  it("POST publishes to the picked integrations and writes the receipt", async () => {
    const { dir } = await publishWorkdir();
    const calls: string[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async (u) => {
        calls.push(String(u));
        if (String(u).endsWith("/integrations"))
          return jsonRes(200, [{ id: "a", name: "Ahsan", identifier: "linkedin" }]);
        if (String(u).endsWith("/upload")) return jsonRes(200, { id: "m-1", path: "/up/f.mp4" });
        return jsonRes(200, [{ id: "post-1" }]);
      },
      probeVideo,
      ensureDelivery: passthroughDelivery,
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a"], captions: { a: "edited caption" } }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.receipt.postIds).toEqual(["post-1"]);
    expect(existsSync(join(dir, "publish-receipt.json"))).toBe(true);
    expect(calls.some((u) => u.endsWith("/posts"))).toBe(true);

    // The receipt now guards a double-post: same POST without force is 412.
    const again = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a"] }),
    });
    expect(again.status).toBe(412);
    const forced = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a"], force: true }),
    });
    expect(forced.status).toBe(200);
  });

  it("youtubePrivacy rides into the /posts settings; absent keeps the safe private default", async () => {
    // 2026-08-29: the panel had no way to say anything but private, so every
    // panel publish landed private — the user found two videos they believed
    // were published sitting private on the channel. The CLI's
    // `--youtube-privacy` plumbing was already there; this is the same
    // options object reaching it from the server.
    const { dir } = await publishWorkdir();
    const postBodies: string[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async (u, init) => {
        if (String(u).endsWith("/integrations"))
          return jsonRes(200, [{ id: "y", name: "Code with Ahsan", identifier: "youtube" }]);
        if (String(u).endsWith("/upload")) return jsonRes(200, { id: "m-1", path: "/up/f.mp4" });
        postBodies.push(String((init as { body?: unknown })?.body ?? ""));
        return jsonRes(200, [{ id: "post-1" }]);
      },
      probeVideo,
      ensureDelivery: passthroughDelivery,
    });
    close = server.close;
    const settingsOf = (raw: string): { type?: string } =>
      (JSON.parse(raw) as { posts: Array<{ settings: { type?: string } }> }).posts[0]!.settings;

    const pub = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["y"], youtubePrivacy: "public" }),
    });
    expect(pub.status).toBe(200);
    expect(settingsOf(postBodies[0]!).type).toBe("public");

    // Absent → buildPostsPayload's own default, the one safe place that
    // decides it (force: the first publish wrote a receipt).
    const silent = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["y"], force: true }),
    });
    expect(silent.status).toBe(200);
    expect(settingsOf(postBodies[1]!).type).toBe("private");
  });

  it("zod 400s: no integrationIds; a past schedule time is rejected", async () => {
    const { dir } = await publishWorkdir();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async () => jsonRes(200, []),
    });
    close = server.close;
    const missing = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: [] }),
    });
    expect(missing.status).toBe(400);
    const past = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a"], at: "2020-01-01T00:00:00Z" }),
    });
    expect(past.status).toBe(400);
    // A typo'd privacy is REFUSED, never coerced (§93a, the flag's own rule):
    // falling back to a value that publishes to a subscriber list is exactly
    // the accident this enum exists to prevent.
    const privacy = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a"], youtubePrivacy: "pubic" }),
    });
    expect(privacy.status).toBe(400);
  });

  it("a Postiz-side failure surfaces verbatim as 502 and writes NO receipt", async () => {
    const { dir } = await publishWorkdir();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: cfg,
      publishEnv: env,
      publishFetch: async (u) => {
        if (String(u).endsWith("/integrations"))
          return jsonRes(200, [{ id: "a", name: "Ahsan", identifier: "linkedin" }]);
        return new Response("bad settings", { status: 400 });
      },
      probeVideo,
      ensureDelivery: passthroughDelivery,
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/publish`, {
      method: "POST",
      body: JSON.stringify({ integrationIds: ["a"] }),
    });
    expect(res.status).toBe(502);
    expect(existsSync(join(dir, "publish-receipt.json"))).toBe(false);
  });
});
