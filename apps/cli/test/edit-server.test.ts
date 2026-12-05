import { describe, expect, it, afterEach } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { EditHealthSchema } from "../src/edit-health";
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
  it("serves the production document", async () => {
    const dir = await fixtureWorkdir();
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/api/production`);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.renderProps.videoFileName).toBe("clip.mp4");
    expect(body.overrides).toEqual({
      theme: {},
      scenes: {},
      captions: {},
      captionWordsHidden: {},
      captionRangeEdits: [],
      captionLineTiming: {},
      captionLineWindows: {},
      splits: [],
      cuts: [],
      redactions: [],
      cleanup: { reasons: {}, kept: [], dismissed: [] },
    });
    expect("autoRedactions" in body).toBe(false);
  });

  it("serves autoRedactions from production.json on /api/production when present", async () => {
    const dir = await fixtureWorkdir();
    await writeFile(
      join(dir, "production.json"),
      JSON.stringify({
        redactions: [
          {
            id: "auto-0",
            srcStart: 1.5,
            srcEnd: 4.0,
            rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.05 },
            style: "blur",
            source: "auto",
          },
        ],
      }),
    );
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/api/production`);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.autoRedactions).toHaveLength(1);
    expect(body.autoRedactions[0].id).toBe("auto-0");
  });

  it("identifies itself and its project on /api/health", async () => {
    // The contract the port-conflict flow attaches on (edit-health.ts): a
    // second `ossclip edit` on this same workdir must be able to recognise
    // THIS server rather than dying on EADDRINUSE.
    const dir = await fixtureWorkdir();
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/api/health`);
    expect(res.status).toBe(200);
    const body = EditHealthSchema.parse(await res.json());
    expect(body.workdir).toBe(dir);
    expect(body.pid).toBe(process.pid);
    // Read from the manifest, never a literal (R22 §113) — so this asserts
    // agreement with package.json rather than a number typed twice.
    expect(body.version).toBe(
      JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version,
    );
  });

  it("reports the picker state on /api/health when no project is open", async () => {
    // Null, not omitted: the flow compares workdirs, and a bare `ossclip edit`
    // attaching to a server that HAS a project open would silently switch the
    // user's project (R17 §83's mutable workdir).
    const server = await startEditServer(undefined, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const body = EditHealthSchema.parse(await (await fetch(`${server.url}/api/health`)).json());
    expect(body.workdir).toBeNull();
  });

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

  it("serves a pre-§137 doc as parsed — the caption key migration is the EDITOR's job", async () => {
    // §137 Task 6's decision, pinned at the endpoint it was made about. The
    // migration resolves a positional key by taking the source anchor of the
    // word it named, and THESE ARE THE WORDS IT WOULD ASK: served exactly as
    // the pre-§137 file holds them, with no `srcStart` on any of them. A
    // `migrateCaptionKeys` call here would therefore resolve nothing, report
    // every edit as lost, and return an empty caption map — inert in
    // production while passing a test written against repaired lines. The
    // editor backfills these words on load (`anchorCaptionLines`) and
    // migrates against the result, which is the only place both halves exist.
    // If the repair ever DOES move server-side, this test is the thing to
    // change deliberately rather than the thing to notice afterwards.
    const dir = await fixtureWorkdir();
    await writeFile(
      join(dir, "render-props.json"),
      JSON.stringify({
        videoFileName: "clip.mp4",
        sceneCues: [],
        spans: [{ srcIn: 10, srcOut: 41.9, outIn: 0, outOut: 31.9 }],
        captionLines: [
          { words: [{ text: "batch,", start: 0.09, end: 0.47 }], start: 0.09, end: 0.47 },
        ],
      }),
    );
    await writeFile(
      join(dir, "overrides.json"),
      JSON.stringify({ captions: { "0": { text: "Bash,", was: "batch," } } }),
    );
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/production`)).json();
    expect(Object.keys(body.overrides.captions)).toEqual(["0"]);
    expect(body.renderProps.captionLines[0].words[0].srcStart).toBeUndefined();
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

  it("refuses a workdir with no production in it, naming the directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-empty-"));
    await expect(startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS })).rejects.toThrow(dir);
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

  // chmod 000 does not stop root or work on Windows — the read succeeds and
  // the 500 path never fires. Skipped rather than left red in containered CI
  // running as root or on Windows.
  it.skipIf(process.platform === "win32" || (typeof process.getuid === "function" && process.getuid() === 0))(
    "turns a mid-stream read failure into a 500 instead of crashing",
  async () => {
    const dir = await fixtureWorkdir();
    // Passes the existsSync check but fails when the stream actually opens.
    await chmod(join(dir, "clip.mp4"), 0o000);
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/media/clip.mp4`);
    expect(res.status).toBe(500);
    await chmod(join(dir, "clip.mp4"), 0o644);
  });

  it("412 without command.json, and the production doc says the button can't work", async () => {
    const dir = await fixtureWorkdir();
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/api/render`, { method: "POST" });
    expect(res.status).toBe(412);
    const prod = await (await fetch(`${server.url}/api/production`)).json();
    expect(prod.canRender).toBe(false);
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

  it("§129: a legacy record missing the `produce` literal is healed at spawn", async () => {
    // The field artifact's exact shape: a pre-fix wizard/bare-path run
    // recorded process.argv — `["./folder", "--llm", …]`, no `produce` — and
    // replaying it verbatim died with "error: unknown option '--llm'". The
    // endpoint must prepend the literal so the existing workdir renders
    // WITHOUT re-producing.
    const dir = await fixtureWorkdir();
    await recordCommand(dir, "console.log(JSON.stringify(process.argv.slice(2)))", [
      "./folder",
      "--llm",
      "mock",
    ]);
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    expect((await fetch(`${server.url}/api/render`, { method: "POST" })).status).toBe(202);
    const status = await awaitRenderExit(server.url);
    expect(status.exitCode).toBe(0);
    const argvLine = status.lines.find((l) => l.startsWith("["));
    expect(argvLine).toBeDefined();
    expect(JSON.parse(argvLine!)).toEqual(["produce", "./folder", "--llm", "mock"]);
  });

  it("§129: a modern record already starting with `produce` replays untouched", async () => {
    const dir = await fixtureWorkdir();
    await recordCommand(dir, "console.log(JSON.stringify(process.argv.slice(2)))", [
      "produce",
      "./folder",
      "--llm",
      "mock",
    ]);
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    expect((await fetch(`${server.url}/api/render`, { method: "POST" })).status).toBe(202);
    const status = await awaitRenderExit(server.url);
    expect(status.exitCode).toBe(0);
    const argvLine = status.lines.find((l) => l.startsWith("["));
    expect(argvLine).toBeDefined();
    // Exactly one `produce` — the heal must never stack a second one.
    expect(JSON.parse(argvLine!)).toEqual(["produce", "./folder", "--llm", "mock"]);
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

  it("a custom out BESIDE the recorded folder passes through to the spawn", async () => {
    const dir = await fixtureWorkdir();
    const clips = join(dir, "clips");
    await mkdir(clips);
    await recordCommand(dir, "console.log(JSON.stringify(process.argv.slice(2)))", [
      "produce",
      clips,
      "--llm",
      "mock",
    ]);
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    // The default out shape itself: a sibling sharing the folder's prefix,
    // which a naive startsWith containment check would wrongly refuse.
    const out = join(dir, "clips.ossclip.mp4");
    const res = await fetch(`${server.url}/api/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ out }),
    });
    expect(res.status).toBe(202);
    const status = await awaitRenderExit(server.url);
    expect(status.exitCode).toBe(0);
    const argvLine = status.lines.find((l) => l.startsWith("["));
    expect(argvLine).toBeDefined();
    expect(JSON.parse(argvLine!)).toEqual(["produce", clips, "--llm", "mock", "--out", out]);
  });

  it("tells the child which workdir it is replaying (OSSCLIP_REPLAY_WORKDIR)", async () => {
    // Part 3 of the same field cascade: produce compares this against the
    // workdir it derives and warns when the folder re-keyed — the edits in
    // THIS workdir's overrides.json would not apply to that render.
    const dir = await fixtureWorkdir();
    await recordCommand(dir, "console.log('replaying: ' + process.env.OSSCLIP_REPLAY_WORKDIR)");
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    expect((await fetch(`${server.url}/api/render`, { method: "POST" })).status).toBe(202);
    const status = await awaitRenderExit(server.url);
    expect(status.exitCode).toBe(0);
    expect(status.lines.join("\n")).toContain(`replaying: ${dir}`);
  });

  it("cancel kills the child and the status says CANCELLED, not failed (R16 §60)", async () => {
    const dir = await fixtureWorkdir();
    await recordCommand(dir, "setTimeout(() => {}, 10000)");
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    // Nothing to cancel yet — 409, not a silent ok.
    expect((await fetch(`${server.url}/api/render/cancel`, { method: "POST" })).status).toBe(409);
    expect((await fetch(`${server.url}/api/render`, { method: "POST" })).status).toBe(202);
    expect((await fetch(`${server.url}/api/render/cancel`, { method: "POST" })).status).toBe(202);
    let status = { running: true, exitCode: null as number | null, cancelled: false };
    for (let i = 0; i < 50 && (status.running || status.exitCode === null); i++) {
      await new Promise((r) => setTimeout(r, 100));
      status = await (await fetch(`${server.url}/api/render/status`)).json();
    }
    expect(status.running).toBe(false);
    expect(status.cancelled).toBe(true);
    // A NEW render resets the flag — the last run's cancel is not this run's.
    expect((await fetch(`${server.url}/api/render`, { method: "POST" })).status).toBe(202);
    const fresh = await (await fetch(`${server.url}/api/render/status`)).json();
    expect(fresh.cancelled).toBe(false);
  });

  it("409 while a render is already running; server close kills the child", async () => {
    const dir = await fixtureWorkdir();
    await recordCommand(dir, "setTimeout(() => {}, 10000)");
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    expect((await fetch(`${server.url}/api/render`, { method: "POST" })).status).toBe(202);
    expect((await fetch(`${server.url}/api/render`, { method: "POST" })).status).toBe(409);
    const status = await (await fetch(`${server.url}/api/render/status`)).json();
    expect(status.running).toBe(true);
    // afterEach's close() kills the child — the suite must not hang on it.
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

  it("serves audio.wav as audio/wav — the timing editor's waveform source", async () => {
    // produce writes `audio.wav` into every workdir, and the caption timing
    // editor fetches it through /media. octet-stream happens to satisfy
    // fetch + decodeAudioData, but not a future <audio> element, so the
    // type is pinned here.
    const dir = await fixtureWorkdir();
    await writeFile(join(dir, "audio.wav"), "not-a-real-wav");
    const server = await startEditServer(dir, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/media/audio.wav`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/wav");
    expect(await res.text()).toBe("not-a-real-wav");
  });
});

