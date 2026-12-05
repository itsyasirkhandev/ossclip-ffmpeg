import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addLibraryEntry, loadOverlayLibrary } from "../src/overlay-library";
import { removeLibraryEntry, updateLibraryEntry } from "../src/overlay-library-manage";

const SAMPLE_SVG = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>',
);

describe("updateLibraryEntry and removeLibraryEntry", () => {
  it("updates name, aliases, kind, look, and sound of an existing entry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-lib-manage-"));
    try {
      const added = await addLibraryEntry(SAMPLE_SVG, { name: "React", kind: "logo" }, dir);
      const updated = await updateLibraryEntry(
        added.id,
        { name: "React JS", aliases: ["React", "ReactJS"], kind: "image", look: "card", sound: null },
        dir,
      );
      expect(updated.names).toEqual(["React JS", "React", "ReactJS"]);
      expect(updated.kind).toBe("image");
      expect(updated.look).toBe("card");
      expect(updated.sound).toBeNull();

      const reloaded = loadOverlayLibrary(dir).entries.find((e) => e.id === added.id);
      expect(reloaded).toMatchObject({
        id: added.id,
        names: ["React JS", "React", "ReactJS"],
        kind: "image",
        look: "card",
        sound: null,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("promotes an unindexed drop-in file into library.json on update and removes both index + file on delete", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-lib-dropin-"));
    try {
      const dropinPath = join(dir, "docker.svg");
      writeFileSync(dropinPath, SAMPLE_SVG);
      const updated = await updateLibraryEntry(
        "docker",
        { name: "Docker", aliases: ["Containers"], kind: "logo" },
        dir,
      );
      expect(updated.names).toEqual(["Docker", "Containers"]);
      expect(existsSync(dropinPath)).toBe(true);

      await removeLibraryEntry("docker", dir);
      expect(existsSync(dropinPath)).toBe(false);
      expect(loadOverlayLibrary(dir).entries).toEqual([]);
      await expect(removeLibraryEntry("docker", dir)).rejects.toThrow(/no "docker" in the library/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
