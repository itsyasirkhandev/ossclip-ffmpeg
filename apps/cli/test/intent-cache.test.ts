import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { loadCachedIntent, saveCachedIntent } from "../src/interactive/intent-cache";
import {
  cursorLineAndCol,
  deleteWordBackward,
  moveCursorLineEdge,
  moveCursorVertical,
  sanitizeMultilineText,
  wrapIntentLines,
} from "../src/ui/ink/intent-editor";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ossclip-intent-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("intent-cache", () => {
  it("saves, loads, and clears per-input multiline intent", () => {
    const configDir = makeTempDir();
    const video = join(configDir, "clip.mp4");

    expect(loadCachedIntent(video, configDir)).toBeUndefined();

    saveCachedIntent(video, "First line\nSecond line", configDir);
    expect(loadCachedIntent(video, configDir)).toBe("First line\nSecond line");

    saveCachedIntent(video, "   ", configDir);
    expect(loadCachedIntent(video, configDir)).toBeUndefined();
  });

  it("falls back to command.json --intent in .ossclip workdir", () => {
    const root = makeTempDir();
    const configDir = makeTempDir();
    const video = join(root, "demo.mp4");
    const workdir = join(root, ".ossclip", "demo-1234abcd");
    mkdirSync(workdir, { recursive: true });
    writeFileSync(
      join(workdir, "command.json"),
      JSON.stringify({ args: ["produce", video, "--produce", "--intent", "From command json"] }),
    );

    expect(loadCachedIntent(video, configDir)).toBe("From command json");
  });
});

describe("intent-editor", () => {
  it("preserves newlines and wraps long lines within maxWidth", () => {
    expect(sanitizeMultilineText("a\r\nb\tc")).toBe("a\nb  c");

    const lines = wrapIntentLines("hello world this is a long description", 14);
    expect(lines.length).toBeGreaterThan(2);
    for (const line of lines) {
      expect(line.text.length).toBeLessThanOrEqual(14);
    }

    const pos = cursorLineAndCol(lines, lines[1]!.startOffset + 2);
    expect(pos).toEqual({ lineIndex: 1, col: 2 });
  });

  it("moves cursor vertically, to line edges, and deletes words backward", () => {
    const text = "alpha beta\ngamma delta";
    const endOfLine2 = text.length;
    const movedUp = moveCursorVertical(text, endOfLine2, 40, -1);
    expect(movedUp).toBe(10); // end of "alpha beta"

    expect(moveCursorLineEdge(text, 15, "start")).toBe(11);
    expect(moveCursorLineEdge(text, 15, "end")).toBe(text.length);

    const deleted = deleteWordBackward("hello world", 11);
    expect(deleted).toEqual({ text: "hello ", cursor: 6 });
  });
});
