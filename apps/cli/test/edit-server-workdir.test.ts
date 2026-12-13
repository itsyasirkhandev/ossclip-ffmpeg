import { describe, expect, it, afterEach } from "vite-plus/test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordRecentProject } from "../src/edit";
import {
  SHARED_RECENTS,
  fixtureWorkdir,
  recordCommand,
  startTestEditServer as startEditServer,
} from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

describe("reveal output (/api/reveal-output, 2026-08-18)", () => {
  // Every test injects the `reveal` seam (the `generateThumbnail` pattern) —
  // the live path would pop a real Finder/Explorer window on the runner.

  it("412 with no command.json, and with a record that carries no out", async () => {
    const dir = await fixtureWorkdir();
    const revealed: string[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      reveal: (p) => revealed.push(p),
    });
    close = server.close;
    expect((await fetch(`${server.url}/api/reveal-output`, { method: "POST" })).status).toBe(412);
    // A record without -o/--out (and no top-level out) has nothing to reveal
    // either — same 412, not a guess at produce's default out.
    await recordCommand(dir, "console.log('hi')");
    expect((await fetch(`${server.url}/api/reveal-output`, { method: "POST" })).status).toBe(412);
    expect(revealed).toEqual([]);
  });

  it("404 when an out is recorded but nothing has been rendered there yet", async () => {
    const dir = await fixtureWorkdir();
    await recordCommand(dir, "console.log('hi')", [
      "produce",
      "clip.mp4",
      "-o",
      join(dir, "final.mp4"),
    ]);
    const revealed: string[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      reveal: (p) => revealed.push(p),
    });
    close = server.close;
    expect((await fetch(`${server.url}/api/reveal-output`, { method: "POST" })).status).toBe(404);
    expect(revealed).toEqual([]);
  });

  it("reveals the recorded out when the file exists", async () => {
    const dir = await fixtureWorkdir();
    const out = join(dir, "final.mp4");
    await writeFile(out, "rendered");
    // The argv spelling — a legacy record without the top-level `out` field
    // still resolves through -o against the recorded cwd (recordedOutPath's
    // one spelling of the rule).
    await recordCommand(dir, "console.log('hi')", ["produce", "clip.mp4", "-o", "final.mp4"]);
    const revealed: string[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      reveal: (p) => revealed.push(p),
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/reveal-output`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, path: out });
    expect(revealed).toEqual([out]);
  });

  it("NEVER takes a path from the request body — the recorded out wins", async () => {
    // The security stance at the top of edit.ts: this server binds locally,
    // but an endpoint acting on a client-named path is the same door as
    // spawning a client-supplied command. The decoy EXISTS, so a body-reading
    // implementation would happily 200 on it — only ignoring the body
    // reveals the recorded out instead.
    const dir = await fixtureWorkdir();
    const out = join(dir, "final.mp4");
    await writeFile(out, "rendered");
    await recordCommand(dir, "console.log('hi')", ["produce", "clip.mp4", "-o", out]);
    const revealed: string[] = [];
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      reveal: (p) => revealed.push(p),
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/reveal-output`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: join(dir, "clip.mp4") }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).path).toBe(out);
    expect(revealed).toEqual([out]);
  });
});

describe("project open and switch (R17 §83)", () => {
  // Every test points `recentDir` at its own tmp dir — the suite must never
  // read or write the runner's real ~/.ossclip.
  const tmpRecentDir = (): Promise<string> => mkdtemp(join(tmpdir(), "ossclip-recent-"));

  it("starts with NO workdir: production says so, and workdir endpoints 409", async () => {
    const server = await startEditServer(undefined, { port: 0, recentDir: await tmpRecentDir() });
    close = server.close;
    const prod = await (await fetch(`${server.url}/api/production`)).json();
    expect(prod.noWorkdir).toBe(true);
    expect(prod.recent).toEqual([]);
    expect((await fetch(`${server.url}/api/render`, { method: "POST" })).status).toBe(409);
    expect((await fetch(`${server.url}/media/clip.mp4`)).status).toBe(409);
    const put = await fetch(`${server.url}/api/overrides`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme: {}, scenes: {}, captions: {}, splits: [] }),
    });
    expect(put.status).toBe(409);
  });

  it("OSSCLIP_RECENTS_DIR is the home for a writer handed no recentDir", async () => {
    // The leak behind the 2026-09-29 field report: offerEditor starts a server
    // WITHOUT threading `recentDir` through, and the Playwright webServer runs
    // the real CLI the same way. The only thing keeping those writes out of the
    // runner's real ~/.ossclip is this env seam; without it, each test/e2e run
    // prepends its throwaway workdir and, at the 12-entry cap, evicts a project
    // the user actually produced.
    const dir = await fixtureWorkdir();
    const envDir = await mkdtemp(join(tmpdir(), "ossclip-recents-env-"));
    const prior = process.env.OSSCLIP_RECENTS_DIR;
    process.env.OSSCLIP_RECENTS_DIR = envDir;
    try {
      await recordRecentProject(dir);
      expect(JSON.parse(await readFile(join(envDir, "recent-projects.json"), "utf8"))).toEqual([
        dir,
      ]);
    } finally {
      if (prior === undefined) delete process.env.OSSCLIP_RECENTS_DIR;
      else process.env.OSSCLIP_RECENTS_DIR = prior;
    }
  });

  it("POST /api/workdir opens a project and records it recent; a bad dir 400s", async () => {
    const recentDir = await tmpRecentDir();
    const dir = await fixtureWorkdir();
    const server = await startEditServer(undefined, { port: 0, recentDir });
    close = server.close;
    const bad = await fetch(`${server.url}/api/workdir`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: join(dir, "nope") }),
    });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toContain("render-props.json");
    const ok = await fetch(`${server.url}/api/workdir`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: dir }),
    });
    expect(ok.status).toBe(200);
    const prod = await (await fetch(`${server.url}/api/production`)).json();
    expect(prod.noWorkdir).toBeUndefined();
    expect(prod.workdir).toBe(dir);
    expect(prod.renderProps.videoFileName).toBe("clip.mp4");
    expect(prod.recent).toContain(dir);
    // Media serves from the opened project — the 409 state is over.
    expect((await fetch(`${server.url}/media/clip.mp4`)).status).toBe(200);
  });

  it("switching projects swaps the served workdir and stacks recents newest-first", async () => {
    const recentDir = await tmpRecentDir();
    const a = await fixtureWorkdir();
    const b = await fixtureWorkdir();
    await writeFile(join(b, "clip.mp4"), "b-clip");
    const server = await startEditServer(a, { port: 0, recentDir });
    close = server.close;
    const res = await fetch(`${server.url}/api/workdir`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: b }),
    });
    expect(res.status).toBe(200);
    expect(await (await fetch(`${server.url}/media/clip.mp4`)).text()).toBe("b-clip");
    const prod = await (await fetch(`${server.url}/api/production`)).json();
    expect(prod.workdir).toBe(b);
    expect(prod.recent.slice(0, 2)).toEqual([b, a]);
  });

  it("refuses a switch while a render is running", async () => {
    const dir = await fixtureWorkdir();
    await recordCommand(dir, "setTimeout(() => {}, 10000)");
    const other = await fixtureWorkdir();
    const server = await startEditServer(dir, { port: 0, recentDir: await tmpRecentDir() });
    close = server.close;
    expect((await fetch(`${server.url}/api/render`, { method: "POST" })).status).toBe(202);
    const res = await fetch(`${server.url}/api/workdir`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: other }),
    });
    expect(res.status).toBe(409);
  });

  it("GET /api/fs lists directories only, projects flagged and sorted first", async () => {
    const root = await mkdtemp(join(tmpdir(), "ossclip-fs-"));
    await mkdir(join(root, "aaa-plain"));
    await mkdir(join(root, "zzz-proj"));
    await writeFile(join(root, "zzz-proj", "render-props.json"), "{}");
    await writeFile(join(root, "some-file.txt"), "not a directory");
    const server = await startEditServer(undefined, { port: 0, recentDir: await tmpRecentDir() });
    close = server.close;
    const res = await fetch(`${server.url}/api/fs?dir=${encodeURIComponent(root)}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      dir: string;
      parent: string | null;
      isWorkdir: boolean;
      entries: Array<{ name: string; path: string; isWorkdir: boolean }>;
    };
    expect(body.dir).toBe(root);
    expect(body.parent).toBe(tmpdir());
    expect(body.isWorkdir).toBe(false);
    // The project sorts FIRST despite its name sorting last — flag beats name.
    expect(body.entries.map((e) => e.name)).toEqual(["zzz-proj", "aaa-plain"]);
    expect(body.entries[0]!.isWorkdir).toBe(true);
    expect(body.entries[1]!.isWorkdir).toBe(false);
  });
});

describe("GET /api/cleanup (cut review step 2, 2026-08-19)", () => {
  const cleanupOf = async (url: string): Promise<{ status: number; cutlist: unknown[] }> => {
    const res = await fetch(`${url}/api/cleanup`);
    const body = (await res.json()) as { cutlist?: unknown[] };
    return { status: res.status, cutlist: body.cutlist ?? [] };
  };

  it("serves the labeled cutlist produce wrote into production.json", async () => {
    const dir = await fixtureWorkdir();
    const cutlist = [
      { srcIn: 0, srcOut: 8, kind: "keep" },
      { srcIn: 8, srcOut: 11, kind: "remove", reason: "pause", confidence: 0.9 },
      { srcIn: 11, srcOut: 20, kind: "keep" },
    ];
    await writeFile(join(dir, "production.json"), JSON.stringify({ cutlist }));
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const { status, cutlist: served } = await cleanupOf(server.url);
    expect(status).toBe(200);
    expect(served).toEqual(cutlist);
  });

  it("prefers cutlistProposed over cutlist (cut review step 3) — a declined pause must stay visible", async () => {
    // The resolved `cutlist` has already merged a vetoed removal into a plain
    // keep, so serving it would hide the very veto the checkboxes exist to
    // show; the PROPOSAL is what the editor reasons about, with the user's
    // `cleanup` choices applied client-side through the same pure function
    // produce ran.
    const dir = await fixtureWorkdir();
    const cutlistProposed = [
      { srcIn: 0, srcOut: 8, kind: "keep" },
      { srcIn: 8, srcOut: 11, kind: "remove", reason: "pause", confidence: 0.9 },
      { srcIn: 11, srcOut: 20, kind: "keep" },
    ];
    await writeFile(
      join(dir, "production.json"),
      JSON.stringify({
        cutlist: [{ srcIn: 0, srcOut: 20, kind: "keep" }],
        cutlistProposed,
      }),
    );
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    expect((await cleanupOf(server.url)).cutlist).toEqual(cutlistProposed);
  });

  it("a hand-edited bad span drops ALONE — the rest of the cutlist survives it", async () => {
    // The zod-per-span rule: one string srcIn must cost exactly one span,
    // not the whole endpoint (a NaN through a cast would position a seam
    // off-screen; a throw would 500 the read path).
    const dir = await fixtureWorkdir();
    await writeFile(
      join(dir, "production.json"),
      JSON.stringify({
        cutlist: [
          { srcIn: 0, srcOut: 8, kind: "keep" },
          { srcIn: "eight", srcOut: 11, kind: "remove", reason: "pause" },
          { srcIn: 11, srcOut: 20, kind: "remove", reason: "retake" },
        ],
      }),
    );
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const { cutlist } = await cleanupOf(server.url);
    expect(cutlist).toEqual([
      { srcIn: 0, srcOut: 8, kind: "keep" },
      { srcIn: 11, srcOut: 20, kind: "remove", reason: "retake" },
    ]);
  });

  it("degrades to an empty cutlist when production.json is missing, corrupt, or cutlist-less", async () => {
    // The /api/usage posture, verbatim: GET paths read leniently — the
    // timeline draws no seams, the editor never sees a 500.
    const missing = await fixtureWorkdir();
    const corrupt = await fixtureWorkdir();
    await writeFile(join(corrupt, "production.json"), "{ not json");
    const cutless = await fixtureWorkdir();
    await writeFile(join(cutless, "production.json"), JSON.stringify({ producer: "llm" }));
    for (const dir of [missing, corrupt, cutless]) {
      const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
      close = server.close;
      expect(await cleanupOf(server.url)).toEqual({ status: 200, cutlist: [] });
      server.close();
      close = undefined;
    }
  });

  it("409 with no workdir open, like every workdir endpoint", async () => {
    const server = await startEditServer(undefined, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    expect((await fetch(`${server.url}/api/cleanup`)).status).toBe(409);
  });
});
