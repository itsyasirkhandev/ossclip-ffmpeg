import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  rankSuggestions,
  scanLikelyDirs,
  type CandidateFile,
} from "../src/interactive/suggest-inputs";

/**
 * "The video I just recorded" is nearly always the newest video file in the
 * working directory, Downloads, or Movies — so the wizard offers those three
 * before it offers a file picker (§136). Ranking is pure over an injected
 * listing, so none of these rules needs a real home directory.
 */
const NOW = 1_760_000_000_000;
const HOME = "/Users/a";
const f = (path: string, ageMs: number, size = 1_000_000): CandidateFile => ({
  path,
  mtimeMs: NOW - ageMs,
  size,
});

describe("rankSuggestions", () => {
  it("drops ossclip's own output — re-cutting a finished cut is never the intent", () => {
    const out = rankSuggestions([f("/x/take.ossclip.mp4", 1), f("/x/take.mp4", 2)], NOW, HOME);
    expect(out.map((s) => s.path)).toEqual(["/x/take.mp4"]);
  });

  it("reserves a working-directory slot against strictly newer downloads", () => {
    // The regression behind §136's promise: a staged take a week old lost to
    // two browser downloads, so the wizard never offered the user's own work
    // by name — it only ever scanned it.
    const out = rankSuggestions(
      [
        f("/w/staged.mp4", 604_800_000),
        f("/Users/a/Downloads/fresh.mp4", 60_000),
        f("/Users/a/Downloads/fresher.mp4", 30_000),
      ],
      NOW,
      HOME,
      3,
      "/w",
    );
    expect(out.map((s) => s.path)).toEqual([
      "/w/staged.mp4",
      "/Users/a/Downloads/fresher.mp4",
      "/Users/a/Downloads/fresh.mp4",
    ]);
  });
});

/**
 * The only I/O in the module, and the only place its load-bearing invariants
 * live: a missing or unreadable directory is skipped rather than thrown, a
 * file that vanishes between readdir and stat is skipped alone, `.MP4` is
 * matched on a real filename, and a symlinked take is followed the way
 * `listFolderVideos` follows one. A refactor that loses any of these reads as
 * "the wizard crashes on startup for anyone without ~/Movies".
 */
describe("scanLikelyDirs", () => {
  const scratch = (): string => mkdtempSync(join(tmpdir(), "ossclip-suggest-"));

  it("returns only the videos, tolerating a directory that is not there", async () => {
    const root = scratch();
    writeFileSync(join(root, "a.MP4"), "not really a video");
    writeFileSync(join(root, "notes.txt"), "notes");
    mkdirSync(join(root, "nested"));
    // Followed, per concat.ts's rationale — staging takes as symlinks into
    // another drive is normal.
    symlinkSync(join(root, "a.MP4"), join(root, "linked.mov"));
    // Stands in for the readdir/stat delete race: stat throws, one file only.
    symlinkSync(join(root, "gone.mp4"), join(root, "ghost.mp4"));
    // Following symlinks means the target has to be re-checked: a link to a
    // DIRECTORY named with a video extension would otherwise be offered,
    // carrying the directory's size and mtime.
    symlinkSync(join(root, "nested"), join(root, "takes.mp4"));

    const out = await scanLikelyDirs([join(root, "nope"), root]);
    expect(out.map((c) => c.path).sort()).toEqual([join(root, "a.MP4"), join(root, "linked.mov")]);
    expect(out[0].size).toBeGreaterThan(0);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "skips an unreadable directory instead of failing the wizard",
    async () => {
      const root = scratch();
      const closed = join(root, "closed");
      mkdirSync(closed);
      writeFileSync(join(closed, "take.mp4"), "not really a video");
      chmodSync(closed, 0o000);
      try {
        await expect(scanLikelyDirs([closed])).resolves.toEqual([]);
      } finally {
        // Leaving it at 000 makes the OS's tmp reaper unable to clean up.
        chmodSync(closed, 0o755);
      }
    },
  );
});
