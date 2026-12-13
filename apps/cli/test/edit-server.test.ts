import { describe, expect, it, afterEach } from "vite-plus/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  CLIP_CONTENT,
  SHARED_RECENTS,
  awaitRenderExit,
  fixtureWorkdir,
  recordCommand,
  startTestEditServer as startEditServer,
} from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

describe("edit server", () => {
  it("saves overrides to disk", async () => {
    const dir = await fixtureWorkdir();
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const doc = { theme: {}, scenes: { "scene-0": { props: { value: "999%" }, elements: {} } } };
    const res = await fetch(`${server.url}/api/overrides`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(doc),
    });
    expect(res.status).toBe(200);
    const onDisk = JSON.parse(await readFile(join(dir, "overrides.json"), "utf8"));
    expect(onDisk.scenes["scene-0"].props.value).toBe("999%");
  });

  it("rejects a malformed override document rather than writing it", async () => {
    const dir = await fixtureWorkdir();
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/api/overrides`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scenes: { "scene-0": { elements: { v: { scale: -3 } } } } }),
    });
    expect(res.status).toBe(400);
  });

  it("refuses a %2F-encoded traversal into a numeric-prefix sibling directory", async () => {
    // Reviewer's concrete failing input: workdir "clip-1"-shaped, sibling
    // "clip-10"-shaped — a naive `file.startsWith(workdir)` check is fooled
    // because "/tmp/clip-10" starts with the string "/tmp/clip-1".
    const dir = await fixtureWorkdir();
    const siblingDir = `${dir}0`; // e.g. ossclip-edit-XXXXXX -> ossclip-edit-XXXXXX0
    await mkdir(siblingDir, { recursive: true });
    await writeFile(join(siblingDir, "secret.txt"), "TOP SECRET NUMERIC SIBLING");

    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/media/..%2F${basename(siblingDir)}%2Fsecret.txt`);
    const body = await res.text();
    expect(res.status).toBe(404);
    expect(body).not.toContain("TOP SECRET NUMERIC SIBLING");
  });

  it("refuses a %2F-encoded traversal into a hyphen-suffixed sibling directory", async () => {
    // Reviewer's second concrete input: "/tmp/wd" vs "/tmp/wd-evil/secret" —
    // same class of bug, different sibling-naming shape.
    const dir = await fixtureWorkdir();
    const siblingDir = `${dir}-evil`;
    await mkdir(siblingDir, { recursive: true });
    await writeFile(join(siblingDir, "secret.txt"), "TOP SECRET HYPHEN SIBLING");

    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/media/..%2F${basename(siblingDir)}%2Fsecret.txt`);
    const body = await res.text();
    expect(res.status).toBe(404);
    expect(body).not.toContain("TOP SECRET HYPHEN SIBLING");
  });

  it("replays ONLY the recorded argv, capturing output — the request body is never executed", async () => {
    const dir = await fixtureWorkdir();
    await recordCommand(dir, "console.log('hi from the recorded command')");
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    // A client-supplied command in the body must be IGNORED outright — a
    // locally-bound server that ran it would still be a browser-reachable
    // shell.
    const res = await fetch(`${server.url}/api/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ execPath: "/bin/sh", script: "-c", args: ["echo pwned"] }),
    });
    expect(res.status).toBe(202);
    const status = await awaitRenderExit(server.url);
    expect(status.exitCode).toBe(0);
    expect(status.lines.join("\n")).toContain("hi from the recorded command");
    expect(status.lines.join("\n")).not.toContain("pwned");
    // The spawn stamp rides along (R13) — the panel's elapsed clock derives
    // from the SERVER's time so a page reload mid-render stays honest.
    expect(typeof (status as { startedAt?: number }).startedAt).toBe("number");
    // The production doc now reports the button usable.
    const prod = await (await fetch(`${server.url}/api/production`)).json();
    expect(prod.canRender).toBe(true);
  });

  // 2026-08-18 field cascade: a custom out INSIDE a recorded FOLDER input
  // means the next produce ingests the output as a source clip, re-keys the
  // workdir and silently abandons the saved edits. The endpoint mirrors
  // produce's own refusal so the failure is a 400 the page can show, not a
  // spawned child dying in the log tail. The input is derived from the
  // RECORDED command only — never the request body.
  it("400s a custom out inside a recorded folder input, spawning nothing", async () => {
    const dir = await fixtureWorkdir();
    const clips = join(dir, "clips");
    await mkdir(clips);
    await recordCommand(dir, "console.log('must never run')", ["produce", clips, "--llm", "mock"]);
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/api/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ out: join(clips, "final.mp4") }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/ingest this output as a source clip/);
    // Refused at the gate — no child was spawned.
    const status = await (await fetch(`${server.url}/api/render/status`)).json();
    expect(status.running).toBe(false);
  });

  it("pins INIT_CWD to the recorded cwd, over the editor's own (2026-11-30)", async () => {
    const dir = await fixtureWorkdir();
    await recordCommand(dir, "console.log('init: ' + process.env.INIT_CWD)");
    const before = process.env.INIT_CWD;
    process.env.INIT_CWD = "/somewhere/else";
    try {
      const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
      close = server.close;
      expect((await fetch(`${server.url}/api/render`, { method: "POST" })).status).toBe(202);
      const status = await awaitRenderExit(server.url);
      expect(status.lines.join("\n")).toContain(`init: ${dir}`);
    } finally {
      if (before === undefined) delete process.env.INIT_CWD;
      else process.env.INIT_CWD = before;
    }
  });

  it("honours a Range request with a 206 and Content-Range", async () => {
    const dir = await fixtureWorkdir();
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/media/clip.mp4`, { headers: { range: "bytes=0-3" } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 0-3/${CLIP_CONTENT.length}`);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    const body = await res.text();
    expect(body).toBe(CLIP_CONTENT.slice(0, 4));
  });
});
