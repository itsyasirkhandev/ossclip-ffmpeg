import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  addUserSfxSound,
  deleteUserSfxSound,
  loadSfxLibrary,
  updateUserSfxSound,
} from "../src/sfx-pack";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ossclip-sfx-crud-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("sfx-pack bundled viral sounds and CRUD", () => {
  it("loads bundled starter pack including viral sound effects", () => {
    const userDir = makeTempDir();
    const lib = loadSfxLibrary({ userDir, includeBundled: true });
    const ids = new Set(lib.sounds.map((s) => s.id));
    for (const viralId of [
      "vine-boom",
      "swoosh-whip",
      "notification-ping",
      "camera-shutter",
      "glitch-burst",
      "coin-bling",
      "success-chime",
      "bass-drop",
    ]) {
      expect(ids.has(viralId)).toBe(true);
    }
  });

  it("adds, updates, and deletes user sounds and can hide bundled sounds", () => {
    const userDir = makeTempDir();
    const added = addUserSfxSound({
      id: "custom-pop",
      whenToUse: "Custom bubble pop for UI tooltips.",
      tags: ["viral"],
      gain: 0.85,
      audioBytes: Buffer.from("ID3dummy"),
      ext: ".mp3",
      userDir,
    });
    expect(added.id).toBe("custom-pop");

    let lib = loadSfxLibrary({ userDir, includeBundled: true });
    expect(lib.sounds.find((s) => s.id === "custom-pop")?.whenToUse).toBe(
      "Custom bubble pop for UI tooltips.",
    );

    const updated = updateUserSfxSound({
      id: "custom-pop",
      whenToUse: "Updated tooltip pop.",
      gain: 1.1,
      tags: ["viral", "ui"],
      userDir,
    });
    expect(updated?.whenToUse).toBe("Updated tooltip pop.");
    expect(updated?.gain).toBe(1.1);

    const updatedBundled = updateUserSfxSound({
      id: "whoosh-soft",
      whenToUse: "Overridden soft whoosh.",
      userDir,
    });
    expect(updatedBundled?.whenToUse).toBe("Overridden soft whoosh.");

    expect(deleteUserSfxSound({ id: "custom-pop", userDir })).toBe(true);
    expect(deleteUserSfxSound({ id: "whoosh-soft", userDir })).toBe(true);

    lib = loadSfxLibrary({ userDir, includeBundled: true });
    expect(lib.sounds.some((s) => s.id === "custom-pop")).toBe(false);
    expect(lib.sounds.some((s) => s.id === "whoosh-soft")).toBe(false);
  });
});
