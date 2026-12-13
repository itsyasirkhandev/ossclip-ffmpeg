import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  folderManifestKey,
  listFolderVideos,
  outPathInsideInput,
  probeClipsWithAudioGuard,
  type ConcatEntry,
} from "../src/concat";

describe("folderManifestKey (review fix — workdir must go stale with the folder's content)", () => {
  const entry = (name: string, mtimeMs: number, size = 100): ConcatEntry => ({
    name,
    mtimeMs,
    size,
  });

  it("is the SAME key regardless of enumeration order — `readdir` order is OS-dependent", () => {
    const a = [entry("a.mov", 1), entry("b.mov", 2), entry("c.mov", 3)];
    const b = [entry("c.mov", 3), entry("a.mov", 1), entry("b.mov", 2)];
    expect(folderManifestKey(a, "name")).toBe(folderManifestKey(b, "name"));
  });

  it("injection shape: delimiter characters in a filename cannot collide two different entry sets", () => {
    const one = [entry("a.mov:1:2|b.mov", 4, 3)];
    const two = [entry("a.mov", 2, 1), entry("b.mov", 4, 3)];
    expect(folderManifestKey(one, "name")).not.toBe(folderManifestKey(two, "name"));
  });

  it("§131 field case: a rename alone (same sizes, same mtimes) re-keys; an unchanged manifest never does", () => {
    const workdirHash = (entries: ConcatEntry[]): string =>
      createHash("sha1").update(folderManifestKey(entries, "name")).digest("hex").slice(0, 8);
    const run1 = [
      entry("05B96FC5-F5FD-4847-B269-C8F2E3473718.MP4", 1785938022000, 114591202),
      entry("52924DE0-8F13-4191-A581-08A747F6DE2A.MP4", 1785938022000, 43730595),
      entry("754D3FF1-FA29-44DB-A31F-678593A1A228.MP4", 1785938022000, 25755631),
      entry("E6820A81-F531-49C5-9D11-84A523D30532.MP4", 1785938850000, 179555444),
    ];
    const run2 = [
      entry("1.MP4", 1785938022000, 25755631),
      entry("2.MP4", 1785938022000, 43730595),
      entry("3.MP4", 1785938022000, 114591202),
      entry("4.MP4", 1785938850000, 179555444),
    ];
    expect(workdirHash(run1)).toBe("1addff5a");
    expect(workdirHash(run2)).toBe("202e2b55");
    const restat = run2.map((e) => ({ ...e }));
    expect(workdirHash(restat)).toBe(workdirHash(run2));
  });
});

describe("probeClipsWithAudioGuard", () => {
  it("rejects at the FIRST missing-audio result without waiting on slower probes", async () => {
    const p = probeClipsWithAudioGuard(
      ["a.mov", "b.mov", "c.mov"],
      (name) => {
        if (name === "c.mov") return new Promise<{ hasAudio: boolean }>(() => {});
        return Promise.resolve({ hasAudio: name !== "b.mov" });
      },
      3,
    );
    await expect(p).rejects.toThrow(/no audio stream in: b\.mov/);
    await expect(p).rejects.toThrow(/1 clip was not checked/);
  });

  it("stops launching new probes once the guard has fired", async () => {
    const launched: string[] = [];
    await expect(
      probeClipsWithAudioGuard(
        ["silent.mp4", "b.mov", "c.mov"],
        (name) => {
          launched.push(name);
          return Promise.resolve({ hasAudio: false });
        },
        1,
      ),
    ).rejects.toThrow(/silent\.mp4/);
    expect(launched).toEqual(["silent.mp4"]);
  });

  it("never holds more probes in flight than the pool bound", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    await probeClipsWithAudioGuard(
      ["a", "b", "c", "d", "e", "f"],
      async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 1));
        inFlight--;
        return { hasAudio: true };
      },
      2,
    );
    expect(maxInFlight).toBeLessThanOrEqual(2);
  });

  it("rejects instead of deadlocking when probeOne throws synchronously", async () => {
    await expect(
      probeClipsWithAudioGuard(
        ["a.mov", "b.mov"],
        (name) => {
          if (name === "b.mov") throw new Error("sync throw from b.mov");
          return Promise.resolve({ hasAudio: true });
        },
        1,
      ),
    ).rejects.toThrow(/sync throw from b\.mov/);
  });
});

describe("outPathInsideInput", () => {
  it("is NOT fooled by a sibling that merely shares a prefix — the startsWith trap", () => {
    expect(outPathInsideInput("/a/Clips2/out.mp4", "/a/Clips")).toBe(false);
    expect(outPathInsideInput("/a/Clips-old/out.mp4", "/a/Clips")).toBe(false);
  });
});

describe("listFolderVideos skips ossclip outputs (defense-in-depth, 2026-08-18)", () => {
  it("never lets a prior output into the entries — or into the workdir hash they feed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ossclip-concat-scan-"));
    await writeFile(join(dir, "clip1.mov"), "a");
    await writeFile(join(dir, "clip2.mov"), "b");
    await writeFile(join(dir, "X.ossclip.mp4"), "c");
    await writeFile(join(dir, "X.ossclip_fixed.mp4"), "d");
    await writeFile(join(dir, "notes.txt"), "e");
    const listing = await listFolderVideos(dir);
    expect(listing.entries.map((e) => e.name).sort()).toEqual(["clip1.mov", "clip2.mov"]);
    expect(listing.ossclipOutputCount).toBe(2);
    expect(listing.nonVideoCount).toBe(1);
  });
});
