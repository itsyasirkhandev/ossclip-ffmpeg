import { describe, expect, it, afterEach } from "vite-plus/test";
import { mkdtemp, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { type LoadedSfxSound, type LutLibrary, type SfxLibrary } from "@ossclip/core";
import {
  SHARED_RECENTS,
  fixtureWorkdir,
  startTestEditServer as startEditServer,
} from "./edit-test-helpers";

let close: (() => void) | undefined;
afterEach(() => close?.());

describe("GET /api/sfx/library + /api/sfx/audio", () => {
  const MP3 = Buffer.from("ID3not-a-real-mp3");
  /** No config file at all — the routes' own default has to decide. */
  const noCfg = (): Record<string, never> => ({});

  /** A two-sound library over real files in a tmp dir. */
  async function fixtureLibrary(): Promise<{ dir: string; loadSfx: () => SfxLibrary }> {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-sfx-lib-"));
    await writeFile(join(dir, "ding.mp3"), MP3);
    await writeFile(join(dir, "boom.wav"), MP3);
    const sounds: LoadedSfxSound[] = [
      {
        id: "ding",
        kind: "sound" as const,
        file: "ding.mp3",
        whenToUse: "a point lands",
        tags: [],
        gain: 1,
        durationSec: 0.4,
        absPath: join(dir, "ding.mp3"),
        packName: "ossclip-starter",
      },
      {
        id: "vine-boom",
        kind: "sound" as const,
        file: "boom.wav",
        whenToUse: "comedic beat",
        tags: ["meme"],
        gain: 0.8,
        absPath: join(dir, "boom.wav"),
        packName: "my-pack",
      },
    ];
    return {
      dir,
      loadSfx: () => ({
        sounds,
        issues: [{ pack: "my-pack", issue: 'skipped "x": missing file' }],
      }),
    };
  }

  it("serves the library as METADATA — never an absolute path", async () => {
    const dir = await fixtureWorkdir();
    const lib = await fixtureLibrary();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadSfx: lib.loadSfx,
      loadCfg: noCfg,
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/sfx/library`);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.sounds).toEqual([
      {
        id: "ding",
        whenToUse: "a point lands",
        tags: [],
        gain: 1,
        durationSec: 0.4,
        packName: "ossclip-starter",
      },
      // No `durationSec` key at all when the pack didn't state one — the
      // dropdown shows what the pack says, not a zero it invented.
      {
        id: "vine-boom",
        whenToUse: "comedic beat",
        tags: ["meme"],
        gain: 0.8,
        packName: "my-pack",
      },
    ]);
    // A user pack's typo is shown, not swallowed — the panel is the only
    // surface a ~/.ossclip/sfx author ever sees.
    expect(body.issues).toEqual([{ pack: "my-pack", issue: 'skipped "x": missing file' }]);
    // The paths stay server-side, whatever shape the response grows later.
    expect(JSON.stringify(body)).not.toContain(lib.dir);
  });

  it("serves the library with NO workdir open — it is machine-global, not a project's", async () => {
    const lib = await fixtureLibrary();
    const server = await startEditServer(undefined, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadSfx: lib.loadSfx,
      loadCfg: noCfg,
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/sfx/library`);
    expect(res.status).toBe(200);
    expect((await res.json()).sounds).toHaveLength(2);
  });

  it("streams a sound by id, with the content-type an <audio> element needs", async () => {
    const dir = await fixtureWorkdir();
    const lib = await fixtureLibrary();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadSfx: lib.loadSfx,
      loadCfg: noCfg,
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/sfx/audio?id=ding`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(MP3);
    // A user pack may ship something else; the extension decides, and an
    // unknown one still streams (as octet-stream) rather than 404ing.
    const wav = await fetch(`${server.url}/api/sfx/audio?id=vine-boom`);
    expect(wav.status).toBe(200);
    expect(wav.headers.get("content-type")).toBe("audio/wav");
  });

  it("404s an unknown id, a missing id, and anything shaped like a path", async () => {
    const dir = await fixtureWorkdir();
    const lib = await fixtureLibrary();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadSfx: lib.loadSfx,
      loadCfg: noCfg,
    });
    close = server.close;
    // The traversal case is not a path this route rejects — it is an id
    // nothing answers to. The file served is ALWAYS the one the library
    // resolved, so a client-supplied path has nowhere to land.
    for (const q of [
      "?id=nope",
      "",
      "?id=../../../etc/passwd",
      `?id=${encodeURIComponent(join(lib.dir, "ding.mp3"))}`,
      "?id=..%2F..%2Fetc%2Fpasswd",
    ]) {
      const res = await fetch(`${server.url}/api/sfx/audio${q}`);
      expect(res.status).toBe(404);
      expect((await res.json()).error).toMatch(/no sound/);
    }
  });

  it("404s a sound whose file vanished since the library was read", async () => {
    // `resolveSfxCues`' re-check, at the preview: a pack deleted while the
    // editor is open must be a 404, never a 500 out of statSync.
    const dir = await fixtureWorkdir();
    const lib = await fixtureLibrary();
    await unlink(join(lib.dir, "ding.mp3"));
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadSfx: lib.loadSfx,
      loadCfg: noCfg,
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/sfx/audio?id=ding`);
    expect(res.status).toBe(404);
  });

  /**
   * `sfxBundledPack` reaches the LOADER from both routes. Asserted on the opts
   * the seam was called with, not on the payload, because that is the actual
   * risk: a route that resolved the config but never passed it would serve a
   * menu with the stock sounds still in it, and the next produce run — which
   * does pass it — would refuse to place them.
   */
  describe("the sfxBundledPack config gate", () => {
    /** Records what the routes asked the loader for. */
    function spyLibrary(): { calls: Array<boolean | undefined>; loadSfx: () => SfxLibrary } {
      const calls: Array<boolean | undefined> = [];
      return {
        calls,
        loadSfx: (o: { includeBundled?: boolean } = {}) => {
          calls.push(o.includeBundled);
          return { sounds: [], issues: [] };
        },
      };
    }

    const askedWith = async (sfxBundledPack: unknown): Promise<Array<boolean | undefined>> => {
      const spy = spyLibrary();
      const server = await startEditServer(undefined, {
        port: 0,
        recentDir: SHARED_RECENTS,
        loadSfx: spy.loadSfx,
        loadCfg: () => ({ sfxBundledPack }),
      });
      close = server.close;
      // BOTH routes: they must agree, or the dropdown offers what preview 404s.
      await fetch(`${server.url}/api/sfx/library`);
      await fetch(`${server.url}/api/sfx/audio?id=ding`);
      return spy.calls;
    };

    it("passes false through to the loader from library AND audio", async () => {
      expect(await askedWith(false)).toEqual([false, false]);
    });

    it("passes true, and defaults to true with no key at all", async () => {
      expect(await askedWith(true)).toEqual([true, true]);
      expect(await askedWith(undefined)).toEqual([true, true]);
    });

    it("keeps the bundled pack on a hand-edited non-boolean — parse, never coerce", async () => {
      // `"no"` is truthy; coercion would read it as `true` by accident rather
      // than by rule. Either way the pack stays, but for the stated reason.
      expect(await askedWith("no")).toEqual([true, true]);
      expect(await askedWith(0)).toEqual([true, true]);
    });

    it("shows the loader's empty-library issue instead of an empty menu with no reason", async () => {
      // The user excluded the bundled pack and has no packs of their own. The
      // panel is the only surface that can say so.
      const server = await startEditServer(undefined, {
        port: 0,
        recentDir: SHARED_RECENTS,
        loadCfg: () => ({ sfxBundledPack: false }),
        loadSfx: (o: { includeBundled?: boolean } = {}) => ({
          sounds: [],
          issues: o.includeBundled
            ? []
            : [{ pack: "ossclip-starter", issue: "bundled pack excluded and no user packs found" }],
        }),
      });
      close = server.close;
      const body = await (await fetch(`${server.url}/api/sfx/library`)).json();
      expect(body.sounds).toEqual([]);
      expect(body.issues).toEqual([
        { pack: "ossclip-starter", issue: expect.stringContaining("bundled pack excluded") },
      ]);
    });
  });
});

/**
 * The Color panel's LUT menu (2026-08-30): the .cube library plus the
 * config-level default grade. The library is INJECTED (`loadLuts`), the
 * `loadSfx` rule — nothing here depends on what the developer keeps in
 * ~/.ossclip/luts.
 */
describe("GET /api/luts", () => {
  const fixtureLuts = (): { dir: string; loadLuts: () => LutLibrary } => {
    const dir = "/fake/luts";
    return {
      dir,
      loadLuts: () => ({
        items: [
          { id: "kodak", title: "Kodak 2383", path: join(dir, "kodak.cube") },
          { id: "warm", title: "warm", path: join(dir, "WARM.CUBE") },
        ],
        issues: [{ file: "broken.cube", message: ".cube: missing LUT_3D_SIZE" }],
      }),
    };
  };

  it("serves items as metadata (id, title, file) — never an absolute path", async () => {
    const lut = fixtureLuts();
    // No workdir at all, /api/sfx/library's rule: the menu is machine-global.
    const server = await startEditServer(undefined, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadLuts: lut.loadLuts,
      loadCfg: () => ({}),
    });
    close = server.close;
    const res = await fetch(`${server.url}/api/luts`);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.items).toEqual([
      // `file` keeps the extension as spelled — produce joins it verbatim
      // against ~/.ossclip/luts, and a stem would lose a `.CUBE`.
      { id: "kodak", title: "Kodak 2383", file: "kodak.cube" },
      { id: "warm", title: "warm", file: "WARM.CUBE" },
    ]);
    // A ~/.ossclip/luts author's typo is shown, not swallowed.
    expect(body.issues).toEqual([
      { file: "broken.cube", message: expect.stringContaining("LUT_3D_SIZE") },
    ]);
    expect(JSON.stringify(body)).not.toContain(lut.dir);
  });

  it("carries the config grade VALIDATED — a malformed value reads as no default", async () => {
    const lut = fixtureLuts();
    const withCfg = async (colorGrade: unknown): Promise<unknown> => {
      const server = await startEditServer(undefined, {
        port: 0,
        recentDir: SHARED_RECENTS,
        loadLuts: lut.loadLuts,
        loadCfg: () => ({ colorGrade }),
      });
      close = server.close;
      const body = await (await fetch(`${server.url}/api/luts`)).json();
      server.close();
      return body.configGrade;
    };
    expect(await withCfg({ preset: "punchy", intensity: 0.5 })).toEqual({
      preset: "punchy",
      intensity: 0.5,
    });
    // Absent, malformed and unknown-preset all read as null: produce would
    // ignore them too, and a "Default (…)" entry built from one would offer
    // an inherit that renders as nothing.
    expect(await withCfg(undefined)).toBeNull();
    expect(await withCfg({ preset: "punchy", lut: "x.cube" })).toBeNull();
    expect(await withCfg({ preset: "not-a-preset" })).toBeNull();
    expect(await withCfg("punchy")).toBeNull();
  });
});

/**
 * The SFX plan route (Phase 4, 2026-08-29): the placement plan AND the word
 * space its indices are counted in.
 *
 * The word space is the whole point of the route. `production.sfx.placements[]
 * .word` indexes the REPAIRED transcript, and `transcript.json` — what
 * /api/transcript serves — is the raw one produce wrote before it repaired
 * anything: `applyRepairs` splices, so a repair that changes a word COUNT
 * shifts every index after it. The repair fixture below is deliberately one
 * that does exactly that (two heard words → one corrected word), so a route
 * that served the raw words would fail here rather than merely differ.
 */
describe("GET /api/sfx/plan", () => {
  /** Five raw words; the repair below collapses words 2–3 into one. */
  const RAW_WORDS = [
    { text: "we", start: 0, end: 0.3 },
    { text: "shipped", start: 0.3, end: 0.7 },
    { text: "code", start: 0.7, end: 1.0 },
    { text: "chun", start: 1.0, end: 1.4 },
    { text: "today", start: 1.4, end: 1.8 },
  ];

  const writeProduction = async (dir: string, production: unknown): Promise<void> => {
    await writeFile(join(dir, "production.json"), JSON.stringify(production));
  };

  it("serves the plan plus the REPAIRED word space, not transcript.json's raw one", async () => {
    const dir = await fixtureWorkdir();
    // transcript.json exists and is RAW — exactly the trap: it is right there,
    // it parses, and its indices are wrong.
    await writeFile(
      join(dir, "transcript.json"),
      JSON.stringify({ language: "en", words: RAW_WORDS }),
    );
    await writeProduction(dir, {
      transcript: { language: "en", words: RAW_WORDS },
      repairs: [
        {
          startWord: 2,
          endWord: 3,
          heard: "code chun",
          correction: "codechurn",
          applied: true,
        },
      ],
      sfx: {
        level: "normal",
        placements: [{ soundId: "ding", word: 3, gain: 0.5, rationale: "the point lands" }],
      },
    });
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      // No dictionary from the runner's own config (the loadCfg rule).
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/sfx/plan`)).json();
    expect(body.sfx).toEqual({
      level: "normal",
      placements: [{ soundId: "ding", word: 3, gain: 0.5, rationale: "the point lands" }],
    });
    // FOUR words, not five: the repair merged two. Word 3 — the one the
    // placement is anchored to — is "today" here and "chun" in the raw file.
    expect(body.words).toEqual([
      { text: "we", start: 0, end: 0.3 },
      { text: "shipped", start: 0.3, end: 0.7 },
      { text: "codechurn", start: 0.7, end: 1.4 },
      { text: "today", start: 1.4, end: 1.8 },
    ]);
    expect(body.words[body.sfx.placements[0].word].text).toBe("today");
  });

  it("serves the raw words verbatim when the run repaired nothing", async () => {
    const dir = await fixtureWorkdir();
    await writeProduction(dir, {
      transcript: { language: "en", words: RAW_WORDS },
      sfx: { level: "meme", placements: [] },
    });
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/sfx/plan`)).json();
    expect(body.sfx).toEqual({ level: "meme", placements: [] });
    expect(body.words).toEqual(RAW_WORDS);
  });

  it("carries a placement's sceneId through to the lane", async () => {
    // The scene link (2026-08-29) is what puts the diamond on the graphic
    // rather than on the word, and this route is the only path it takes into
    // the editor. `ProductionSfxSchema` is the parse that guards the payload,
    // so a field it did not know about would be silently stripped here.
    const dir = await fixtureWorkdir();
    await writeProduction(dir, {
      transcript: { language: "en", words: RAW_WORDS },
      sfx: {
        level: "normal",
        placements: [
          { soundId: "whoosh-soft", word: 1, sceneId: "scene-0" },
          { soundId: "ding", word: 4 },
        ],
      },
    });
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/sfx/plan`)).json();
    expect(body.sfx.placements).toEqual([
      { soundId: "whoosh-soft", word: 1, sceneId: "scene-0" },
      // …and a speech-synced placement stays speech-synced: no key invented.
      { soundId: "ding", word: 4 },
    ]);
  });

  it("answers sfx:null for a production planned without --sfx, and still serves the words", async () => {
    const dir = await fixtureWorkdir();
    await writeProduction(dir, { transcript: { language: "en", words: RAW_WORDS } });
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/sfx/plan`)).json();
    // `sfx: null` is the editor's lane-visibility signal — no plan, no lane,
    // and no palette either (produce only applies the override layer when a
    // plan exists).
    expect(body.sfx).toBeNull();
    expect(body.words).toEqual(RAW_WORDS);
  });

  it("answers sfx:null for a hand-edited sfx field that does not parse", async () => {
    const dir = await fixtureWorkdir();
    await writeProduction(dir, {
      transcript: { language: "en", words: RAW_WORDS },
      // `level` is an enum and `word` an index — neither coerces (CLAUDE.md).
      sfx: { level: "loud", placements: [{ soundId: "ding", word: "3" }] },
    });
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/sfx/plan`)).json();
    expect(body.sfx).toBeNull();
    expect(body.words).toEqual(RAW_WORDS);
  });

  it("refuses the WHOLE word list when a stored repair no longer replays", async () => {
    // A repair produce recorded as applied that this replay refuses means the
    // reconstruction is not the array the placements were counted against —
    // and the refused splice can change the count. Serving it anyway would put
    // every marker one word off with nothing said (§137's never-misapply
    // rule), so the list is refused and the lane hides.
    const dir = await fixtureWorkdir();
    await writeProduction(dir, {
      transcript: { language: "en", words: RAW_WORDS },
      repairs: [
        { startWord: 2, endWord: 3, heard: "code chin", correction: "codechurn", applied: true },
      ],
      sfx: { level: "normal", placements: [{ soundId: "ding", word: 3 }] },
    });
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/sfx/plan`)).json();
    expect(body.words).toBeNull();
    // The plan still rides back — it parsed. The editor hides the lane on the
    // missing word space, which is the honest half to withhold.
    expect(body.sfx).not.toBeNull();
  });

  it("replays a repair the gates would refuse — the user confirmed it at the CLI (2026-11-08)", async () => {
    const dir = await fixtureWorkdir();
    await writeProduction(dir, {
      transcript: { language: "en", words: RAW_WORDS },
      repairs: [
        { startWord: 3, endWord: 3, heard: "chun", correction: "n8n", applied: true, byUser: true },
      ],
      sfx: { level: "normal", placements: [{ soundId: "ding", word: 3 }] },
    });
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/sfx/plan`)).json();
    expect(body.words.map((w: { text: string }) => w.text)).toEqual([
      "we",
      "shipped",
      "code",
      "n8n",
      "today",
    ]);
  });

  it("prefers production.json's recorded captionWords over any replay", async () => {
    const dir = await fixtureWorkdir();
    const caption = [
      { text: "we", start: 0, end: 0.3 },
      { text: "SHIPPED", start: 0.3, end: 0.7 },
      { text: "codechurn", start: 0.7, end: 1.4 },
      { text: "today", start: 1.4, end: 1.8 },
    ];
    await writeProduction(dir, {
      transcript: { language: "en", words: RAW_WORDS },
      repairs: [
        { startWord: 2, endWord: 3, heard: "nope", correction: "codechurn", applied: true },
      ],
      captionWords: caption,
      sfx: { level: "normal", placements: [{ soundId: "ding", word: 3 }] },
    });
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const body = await (await fetch(`${server.url}/api/sfx/plan`)).json();
    expect(body.words).toEqual(caption);
  });

  it("degrades to nulls on a missing or corrupt production.json, never a 500", async () => {
    const dir = await fixtureWorkdir();
    const server = await startEditServer(dir, {
      port: 0,
      recentDir: SHARED_RECENTS,
      loadCfg: () => ({}),
    });
    close = server.close;
    const missing = await fetch(`${server.url}/api/sfx/plan`);
    expect(missing.status).toBe(200);
    expect(await missing.json()).toEqual({ sfx: null, words: null });
    await writeFile(join(dir, "production.json"), "{not json");
    const corrupt = await fetch(`${server.url}/api/sfx/plan`);
    expect(corrupt.status).toBe(200);
    expect(await corrupt.json()).toEqual({ sfx: null, words: null });
    // A production.json with no transcript at all (a hand-trimmed file) loses
    // the words, not the server.
    await writeProduction(dir, { sfx: { level: "subtle", placements: [] } });
    const noWords = await fetch(`${server.url}/api/sfx/plan`);
    expect(await noWords.json()).toEqual({ sfx: { level: "subtle", placements: [] }, words: null });
  });

  it("409s with no workdir open — unlike the library, this route IS a project's", async () => {
    const server = await startEditServer(undefined, { port: 0, recentDir: SHARED_RECENTS });
    close = server.close;
    const res = await fetch(`${server.url}/api/sfx/plan`);
    expect(res.status).toBe(409);
  });
});
