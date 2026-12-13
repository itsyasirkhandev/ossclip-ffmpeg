import { afterEach, describe, expect, it } from "vite-plus/test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startEditServer } from "../src/edit";
import {
  GIF,
  PNG,
  SHARED_RECENTS,
  SVG,
  fixtureWorkdir,
  postJson as post,
  writeLibrary,
} from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

async function boot(
  opts: { work?: string; lib?: string } = {},
): Promise<{ url: string; work: string; lib: string }> {
  const work = opts.work ?? (await fixtureWorkdir("ossclip-edit-lib-"));
  const lib = opts.lib ?? (await mkdtemp(join(tmpdir(), "ossclip-lib-")));
  const server = await startEditServer(work, {
    port: 0,
    recentDir: SHARED_RECENTS,
    loadCfg: () => ({}),
    libraryDir: lib,
  });
  close = server.close;
  return { url: server.url, work, lib };
}

/** Five words, one name per word, each 2s apart so no overlap drop fires. */
const WORDS = ["alpha", "bravo", "charlie", "delta", "echo"].map((text, i) => ({
  text,
  start: i * 2,
  end: i * 2 + 0.5,
}));
const snap = (id: string, name: string) => ({ id, name, names: [name], kind: "logo", ext: "png" });

describe("overlay endpoints", () => {
  it("GET /api/overlays/plan serves the plan and the repaired word space", async () => {
    const work = await fixtureWorkdir();
    const overlays = {
      entries: [snap("alpha", "alpha")],
      placements: [{ id: "alpha@0", entryId: "alpha", word: 0, source: "match" }],
    };
    await writeFile(
      join(work, "production.json"),
      JSON.stringify({ transcript: { language: "en", words: WORDS }, overlays }),
    );
    const { url } = await boot({ work });
    const body = await (await fetch(`${url}/api/overlays/plan`)).json();
    expect(body).toEqual({ overlays, words: WORDS });
  });

  it("GET /api/overlays/plan answers null overlays for a pre-overlay production", async () => {
    const work = await fixtureWorkdir();
    await writeFile(
      join(work, "production.json"),
      JSON.stringify({ transcript: { language: "en", words: WORDS } }),
    );
    const { url } = await boot({ work });
    expect(await (await fetch(`${url}/api/overlays/plan`)).json()).toEqual({
      overlays: null,
      words: WORDS,
    });
  });

  it("stage copies into <workdir>/library/<id>.<ext>", async () => {
    const { url, work, lib } = await boot();
    await writeLibrary(lib, [{ id: "party", names: ["Party"], bytes: GIF, ext: "gif" }]);
    const res = await post(`${url}/api/overlays/stage`, { entryId: "party" });
    expect(res.status).toBe(200);
    expect((await res.json()).entry).toEqual({
      id: "party",
      name: "Party",
      names: ["Party"],
      kind: "logo",
      ext: "gif",
    });
    expect(readFileSync(join(work, "library", "party.gif"))).toEqual(GIF);
    // ... and the workdir serves it over /media/ for the preview.
    const media = await fetch(`${url}/media/library/party.gif`);
    expect(media.headers.get("content-type")).toBe("image/gif");
  });

  it("stage re-copies over a stale workdir copy (a tray swap brings new art)", async () => {
    const { url, work, lib } = await boot();
    await writeLibrary(lib, [{ id: "alpha", names: ["alpha"] }]);
    expect((await post(`${url}/api/overlays/stage`, { entryId: "alpha" })).status).toBe(200);
    const fresh = Buffer.concat([PNG, Buffer.from([9, 9, 9])]);
    await writeFile(join(lib, "alpha.png"), fresh);
    expect((await post(`${url}/api/overlays/stage`, { entryId: "alpha" })).status).toBe(200);
    expect(readFileSync(join(work, "library", "alpha.png"))).toEqual(fresh);
  });

  it("a failed re-copy leaves the existing workdir copy in place", async () => {
    const { url, work, lib } = await boot();
    await writeLibrary(lib, [{ id: "alpha", names: ["alpha"] }]);
    expect((await post(`${url}/api/overlays/stage`, { entryId: "alpha" })).status).toBe(200);
    // Read-only library/ folder: the temp copy beside the old one cannot be
    // created, so the swap fails — and must not have deleted the old art first.
    const dir = join(work, "library");
    await chmod(dir, 0o555);
    try {
      const res = await post(`${url}/api/overlays/stage`, { entryId: "alpha" });
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain(lib);
    } finally {
      await chmod(dir, 0o755);
    }
    expect(readFileSync(join(dir, "alpha.png"))).toEqual(PNG);
    expect(readdirSync(dir)).toEqual(["alpha.png"]);
  });

  it("stage of an unknown entry → 404", async () => {
    const { url } = await boot();
    expect((await post(`${url}/api/overlays/stage`, { entryId: "nope" })).status).toBe(404);
    expect((await post(`${url}/api/overlays/stage`, {})).status).toBe(400);
  });

  it("match skips placed/removed entries", async () => {
    const work = await fixtureWorkdir();
    // alpha is in the plan; bravo is in the plan and the user removed it;
    // charlie the user placed by hand; delta and echo are new.
    await writeFile(
      join(work, "production.json"),
      JSON.stringify({
        transcript: { language: "en", words: WORDS },
        overlays: {
          entries: [snap("alpha", "alpha"), snap("bravo", "bravo")],
          placements: [
            { id: "alpha@0", entryId: "alpha", word: 0, source: "match" },
            { id: "bravo@1", entryId: "bravo", word: 1, source: "match" },
          ],
        },
      }),
    );
    const { url, lib } = await boot({ work });
    await writeLibrary(
      lib,
      ["alpha", "bravo", "charlie", "delta", "echo"].map((n) => ({ id: n, names: [n] })),
    );
    const res = await post(`${url}/api/overlays/match`, {
      overlays: {
        edits: { "bravo@1": { removed: true } },
        added: [{ id: "u1", entryId: "charlie", word: 4, source: "user" }],
        entries: [snap("charlie", "charlie")],
      },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    // echo's first mention is word 4 — where the user's own charlie already
    // sits — so it is dropped as an overlap, not stacked onto it. delta (6s)
    // is 2s from charlie (8s) and survives; the removed bravo occupies nothing.
    expect(body.placements).toEqual([
      { id: "delta@3", entryId: "delta", word: 3, source: "match" },
    ]);
    expect(body.entries.map((e: { id: string }) => e.id)).toEqual(["delta"]);
    expect(body.skipped).toBe(3);
    expect(body.dropped).toEqual([
      { entryId: "echo", word: 4, reason: "too close to another overlay" },
    ]);
    // The new match's file is staged; the skipped and dropped ones are not.
    expect(existsSync(join(work, "library", "delta.png"))).toBe(true);
    expect(existsSync(join(work, "library", "echo.png"))).toBe(false);
    expect(existsSync(join(work, "library", "charlie.png"))).toBe(false);
  });

  it("match only hears KEPT words (ruling R6)", async () => {
    const work = await fixtureWorkdir();
    // The last render kept 0–5s and 7–10s: "delta" (6–6.5s) was cut.
    await writeFile(
      join(work, "render-props.json"),
      JSON.stringify({
        videoFileName: "clip.mp4",
        sceneCues: [],
        captionLines: [],
        spans: [
          { srcIn: 0, srcOut: 5, outIn: 0, outOut: 5 },
          { srcIn: 7, srcOut: 10, outIn: 5, outOut: 8 },
        ],
      }),
    );
    await writeFile(
      join(work, "production.json"),
      JSON.stringify({ transcript: { language: "en", words: WORDS } }),
    );
    const { url, lib } = await boot({ work });
    await writeLibrary(lib, [
      { id: "delta", names: ["delta"] },
      { id: "echo", names: ["echo"] },
    ]);
    const body = await (await post(`${url}/api/overlays/match`, {})).json();
    expect(body.placements).toEqual([{ id: "echo@4", entryId: "echo", word: 4, source: "match" }]);
    expect(body.skipped).toBe(0);
  });

  it("match spaces new matches against existing overlays on the OUTPUT clock", async () => {
    const work = await fixtureWorkdir();
    // The render cut 2.6–5.8s, so "delta" (source 6s) plays at 2.8s — 0.8s
    // after the user's overlay on "bravo" (source 2s → output 2s), and
    // "charlie" (source 4s) is gone. On the source clock delta is 4s clear.
    await writeFile(
      join(work, "render-props.json"),
      JSON.stringify({
        videoFileName: "clip.mp4",
        sceneCues: [],
        captionLines: [],
        spans: [
          { srcIn: 0, srcOut: 2.6, outIn: 0, outOut: 2.6 },
          { srcIn: 5.8, srcOut: 10, outIn: 2.6, outOut: 6.8 },
        ],
      }),
    );
    await writeFile(
      join(work, "production.json"),
      JSON.stringify({ transcript: { language: "en", words: WORDS } }),
    );
    const { url, lib } = await boot({ work });
    await writeLibrary(lib, [
      { id: "bravo", names: ["bravo"] },
      { id: "delta", names: ["delta"] },
    ]);
    const body = await (
      await post(`${url}/api/overlays/match`, {
        overlays: {
          added: [{ id: "u1", entryId: "bravo", word: 1, source: "user" }],
          entries: [snap("bravo", "bravo")],
        },
      })
    ).json();
    expect(body.placements).toEqual([]);
    expect(body.dropped).toEqual([
      { entryId: "delta", word: 3, reason: "too close to another overlay" },
    ]);
  });

  it("match reports an entry whose file could not be staged instead of dropping it silently", async () => {
    const work = await fixtureWorkdir();
    await writeFile(
      join(work, "production.json"),
      JSON.stringify({ transcript: { language: "en", words: WORDS } }),
    );
    // A FILE where the workdir's library/ folder should be: staging cannot mkdir.
    await writeFile(join(work, "library"), "in the way");
    const { url, lib } = await boot({ work });
    await writeLibrary(lib, [{ id: "delta", names: ["Delta"] }]);
    const body = await (await post(`${url}/api/overlays/match`, {})).json();
    expect(body.placements).toEqual([]);
    expect(body.entries).toEqual([]);
    expect(body.dropped).toHaveLength(1);
    expect(body.dropped[0]).toMatchObject({ entryId: "delta", word: 3 });
    expect(body.dropped[0].reason).toMatch(/could not stage/);
    expect(body.dropped[0].reason).not.toContain(lib);
  });

  it("match splits skippedPlaced vs skippedRemoved and re-matches removed when includeRemoved is true", async () => {
    const work = await fixtureWorkdir();
    await writeFile(
      join(work, "production.json"),
      JSON.stringify({ transcript: { language: "en", words: WORDS } }),
    );
    const { url, lib } = await boot({ work });
    await writeLibrary(lib, [
      { id: "bravo", names: ["bravo"] },
      { id: "delta", names: ["delta"] },
    ]);
    const overlays = {
      added: [{ id: "bravo-1", entryId: "bravo", word: 1, source: "user" }],
      entries: [snap("bravo", "bravo")],
      edits: { "delta@3": { removed: true } },
    };
    const first = await (await post(`${url}/api/overlays/match`, { overlays })).json();
    expect(first.placements).toEqual([]);
    expect(first.skipped).toBe(2);
    expect(first.skippedPlaced).toBe(1);
    expect(first.skippedRemoved).toBe(1);

    const rematch = await (
      await post(`${url}/api/overlays/match`, { overlays, includeRemoved: true })
    ).json();
    expect(rematch.skippedPlaced).toBe(1);
    expect(rematch.skippedRemoved).toBe(0);
    expect(rematch.placements.length + rematch.dropped.length).toBe(1);
  });

  it("match without a transcript → 400", async () => {
    const { url } = await boot();
    const res = await post(`${url}/api/overlays/match`, {});
    expect(res.status).toBe(400);
    expect(typeof (await res.json()).error).toBe("string");
  });
});

/**
 * Logo candidates (logo-finder Task 6): produce writes the files under
 * `<workdir>/logo-candidates/<id>/`, and the page names one by
 * `(suggestion, n)` only, never by path.
 */
async function candidateWorkdir(): Promise<string> {
  const work = await fixtureWorkdir();
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(work, "logo-candidates", "firebase"), { recursive: true });
  await writeFile(join(work, "logo-candidates", "firebase", "0.svg"), SVG);
  await writeFile(join(work, "logo-candidates", "firebase", "1.png"), PNG);
  const overlays = {
    entries: [],
    placements: [],
    suggestions: [
      {
        id: "firebase",
        name: "Firebase",
        word: 2,
        domain: "firebase.google.com",
        candidates: [
          { file: "logo-candidates/firebase/0.svg", source: "header" },
          { file: "logo-candidates/firebase/1.png", source: "icon", width: 64, height: 64 },
        ],
      },
      // Filed under ANOTHER suggestion's directory: a hand edit the server refuses.
      {
        id: "stray",
        name: "Stray",
        word: 3,
        candidates: [{ file: "logo-candidates/firebase/1.png", source: "og" }],
      },
    ],
  };
  await writeFile(
    join(work, "production.json"),
    JSON.stringify({ transcript: { language: "en", words: WORDS }, overlays }),
  );
  return work;
}

describe("logo candidates", () => {
  it("GET /api/overlays/plan carries the suggestions", async () => {
    const work = await candidateWorkdir();
    const { url } = await boot({ work });
    const body = await (await fetch(`${url}/api/overlays/plan`)).json();
    expect(body.overlays.suggestions.map((s: { id: string }) => s.id)).toEqual([
      "firebase",
      "stray",
    ]);
    expect(body.overlays.suggestions[0].candidates[1]).toEqual({
      file: "logo-candidates/firebase/1.png",
      source: "icon",
      width: 64,
      height: 64,
    });
  });

  it("GET /api/logo-candidates/file serves the bytes with the sandbox headers", async () => {
    const { url } = await boot({ work: await candidateWorkdir() });
    const svg = await fetch(`${url}/api/logo-candidates/file?suggestion=firebase&n=0`);
    expect(svg.status).toBe(200);
    expect(svg.headers.get("content-type")).toBe("image/svg+xml");
    expect(svg.headers.get("content-security-policy")).toMatch(/sandbox/);
    expect(svg.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await svg.arrayBuffer())).toEqual(SVG);
    const png = await fetch(`${url}/api/logo-candidates/file?suggestion=firebase&n=1`);
    expect(png.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await png.arrayBuffer())).toEqual(PNG);
  });

  it("GET /api/logo-candidates/file refuses traversal, unknowns and cross-suggestion files with 404", async () => {
    const { url } = await boot({ work: await candidateWorkdir() });
    for (const q of [
      "suggestion=..%2Fx&n=0",
      "suggestion=../x&n=0",
      "suggestion=nope&n=0",
      "suggestion=firebase&n=2",
      "suggestion=firebase&n=-1",
      "suggestion=firebase&n=0.5",
      "suggestion=firebase",
      "suggestion=stray&n=0",
    ]) {
      const res = await fetch(`${url}/api/logo-candidates/file?${q}`);
      expect(res.status, q).toBe(404);
      expect(await res.json(), q).toEqual({ error: "no such logo candidate" });
    }
  });

  it("GET /api/logo-candidates/file on a workdir without production.json → 404", async () => {
    const { url } = await boot();
    expect((await fetch(`${url}/api/logo-candidates/file?suggestion=firebase&n=0`)).status).toBe(
      404,
    );
  });

  it("no workdir open: the file route is 409, a candidate add is 400", async () => {
    const lib = await mkdtemp(join(tmpdir(), "ossclip-lib-"));
    const server = await startEditServer(undefined, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
      libraryDir: lib,
    });
    close = server.close;
    expect(
      (await fetch(`${server.url}/api/logo-candidates/file?suggestion=firebase&n=0`)).status,
    ).toBe(409);
    const res = await post(`${server.url}/api/library`, {
      name: "X",
      source: { candidate: { suggestion: "firebase", n: 0 } },
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "no such logo candidate" });
  });

  it("POST /api/library with a candidate source adds it under the given name", async () => {
    const { url, lib } = await boot({ work: await candidateWorkdir() });
    const res = await post(`${url}/api/library`, {
      name: "Firebase",
      source: { candidate: { suggestion: "firebase", n: 1 } },
    });
    expect(res.status).toBe(201);
    expect((await res.json()).entry).toEqual({
      id: "firebase",
      names: ["Firebase"],
      kind: "logo",
      format: "png",
    });
    expect(readFileSync(join(lib, "firebase.png"))).toEqual(PNG);
  });

  it("the same candidate twice gives one entry (content-hash reuse, 200)", async () => {
    const { url, lib } = await boot({ work: await candidateWorkdir() });
    const body = { name: "Firebase", source: { candidate: { suggestion: "firebase", n: 0 } } };
    const first = await post(`${url}/api/library`, body);
    expect(first.status).toBe(201);
    const second = await post(`${url}/api/library`, { ...body, name: "Firebase again" });
    expect(second.status).toBe(200);
    expect((await second.json()).entry).toEqual((await first.json()).entry);
    expect((await (await fetch(`${url}/api/library`)).json()).entries).toHaveLength(1);
    expect(readdirSync(lib).sort()).toEqual(["firebase.svg", "library.json"]);
  });

  it("content-hash reuse applies to every source kind", async () => {
    const { url, lib } = await boot();
    await writeLibrary(lib, [{ id: "alpha", names: ["alpha"] }]);
    const before = readFileSync(join(lib, "library.json"), "utf8");
    const src = join(await mkdtemp(join(tmpdir(), "ossclip-src-")), "same.png");
    await writeFile(src, PNG);
    for (const source of [{ path: src }, { data: PNG.toString("base64"), mimeType: "image/png" }]) {
      const res = await post(`${url}/api/library`, { name: "Duplicate", source });
      expect(res.status).toBe(200);
      expect((await res.json()).entry).toEqual({
        id: "alpha",
        names: ["alpha"],
        kind: "logo",
        format: "png",
      });
    }
    expect(readFileSync(join(lib, "library.json"), "utf8")).toBe(before);
    expect(readdirSync(lib).sort()).toEqual(["alpha.png", "library.json"]);
    // Different bytes are still a fresh add.
    const other = await post(`${url}/api/library`, {
      name: "Party",
      source: { data: GIF.toString("base64"), mimeType: "image/gif" },
    });
    expect(other.status).toBe(201);
  });

  /**
   * Final review Minor 2: the candidate passed `existsSync`, then stat or
   * read threw (deleted mid-request, made unreadable), and the fs error fell
   * through as a 500 carrying `<workdir>/logo-candidates/...`. Stand-ins
   * that need no timing race: a directory where the file was (exists, is
   * not a file), and a file with no read permission (stat passes, read throws).
   */
  it("a candidate that is no longer a readable file → 400 no such logo candidate, no workdir path", async () => {
    const work = await candidateWorkdir();
    const { url, lib } = await boot({ work });
    const { mkdir, rm } = await import("node:fs/promises");
    const png = join(work, "logo-candidates", "firebase", "1.png");
    await rm(png);
    await mkdir(png);
    const svg = join(work, "logo-candidates", "firebase", "0.svg");
    await chmod(svg, 0o000);
    try {
      for (const n of [0, 1]) {
        const res = await post(`${url}/api/library`, {
          name: "X",
          source: { candidate: { suggestion: "firebase", n } },
        });
        const text = await res.text();
        expect(res.status, `n=${n}`).toBe(400);
        expect(JSON.parse(text), `n=${n}`).toEqual({ error: "no such logo candidate" });
        expect(text).not.toContain(work);
      }
      // The preview route's matching guard: a directory is not a candidate.
      const res = await fetch(`${url}/api/logo-candidates/file?suggestion=firebase&n=1`);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "no such logo candidate" });
    } finally {
      await chmod(svg, 0o644);
    }
    expect(readdirSync(lib)).toEqual([]);
  });

  it("POST /api/library with an unknown or cross-suggestion candidate → 400", async () => {
    const { url, lib } = await boot({ work: await candidateWorkdir() });
    for (const candidate of [
      { suggestion: "nope", n: 0 },
      { suggestion: "../x", n: 0 },
      { suggestion: "firebase", n: 3 },
      { suggestion: "stray", n: 0 },
    ]) {
      const res = await post(`${url}/api/library`, { name: "X", source: { candidate } });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "no such logo candidate" });
    }
    // n outside 0–3 and a client-sent path are refused by the schema.
    for (const candidate of [
      { suggestion: "firebase", n: 4 },
      { suggestion: "firebase", n: 0, file: "/etc/passwd" },
    ]) {
      expect((await post(`${url}/api/library`, { name: "X", source: { candidate } })).status).toBe(
        400,
      );
    }
    expect(readdirSync(lib)).toEqual([]);
  });
});
