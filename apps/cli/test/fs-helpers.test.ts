import { describe, expect, it } from "vite-plus/test";
import { resolve } from "node:path";
import { deriveWorkdir } from "../src/produce/fs-helpers";

describe("deriveWorkdir", () => {
  it("appends <slug> under --workdir when workdir is a parent folder", () => {
    const out = deriveWorkdir("/tmp/demo/clip.mp4", "abcd1234", "/tmp/work", false);
    expect(out).toBe(resolve("/tmp/work", "clip-abcd1234"));
  });

  it("does not double-nest when --workdir already ends with the computed slug", () => {
    const out = deriveWorkdir("/tmp/demo/clip.mp4", "abcd1234", "/tmp/work/clip-abcd1234", false);
    expect(out).toBe(resolve("/tmp/work/clip-abcd1234"));
  });

  it("respects landscape and original suffixes when checking for nesting", () => {
    const landscape = deriveWorkdir(
      "/tmp/demo/clip.mp4",
      "abcd1234",
      "/tmp/work/clip-abcd1234-16x9",
      true,
    );
    expect(landscape).toBe(resolve("/tmp/work/clip-abcd1234-16x9"));

    const original = deriveWorkdir(
      "/tmp/demo/clip.mp4",
      "abcd1234",
      "/tmp/work/clip-abcd1234-original",
      false,
      "original",
    );
    expect(original).toBe(resolve("/tmp/work/clip-abcd1234-original"));
  });
});
