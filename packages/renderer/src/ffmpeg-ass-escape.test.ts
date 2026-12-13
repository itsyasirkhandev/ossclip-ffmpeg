import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { assFilterExpr } from "./ffmpeg-filtergraph-post";
import { escapeFilterPath } from "./ffmpeg-subtitles";

function hasFfmpeg(): boolean {
  const res = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  return res.status === 0;
}

const MINIMAL_ASS = [
  "[Script Info]",
  "ScriptType: v4.00+",
  "PlayResX: 320",
  "PlayResY: 240",
  "",
  "[V4+ Styles]",
  "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
  "Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1,0,2,10,10,10,1",
  "",
  "[Events]",
  "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  "Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,Hello world",
  "",
].join("\n");

describe("escapeFilterPath & assFilterExpr", () => {
  it("escapes =, :, ', [, ], and backslashes while preserving spaces", () => {
    const raw = "C:\\working_dir\\ttl=63d\\my clip's [1]:final\\subtitles.ass";
    const escaped = escapeFilterPath(raw);
    expect(escaped).toBe(
      "C\\:/working_dir/ttl\\=63d/my clip'\\\\\\''s \\[1\\]\\:final/subtitles.ass",
    );
    expect(escaped).toContain("\\=");
    expect(escaped).toContain("\\:");
    expect(escaped).toContain("\\[");
    expect(escaped).toContain("\\]");
    expect(escaped).toContain("my clip");
  });

  it("formats assFilterExpr with explicit filename= and optional fontsdir=", () => {
    const assPath = "/working_dir/run/ttl=63d/subtitles.ass";
    const fontsDir = "/working_dir/run/ttl=63d/fonts";
    expect(assFilterExpr(assPath)).toBe("ass=filename='/working_dir/run/ttl\\=63d/subtitles.ass'");
    expect(assFilterExpr(assPath, fontsDir)).toBe(
      "ass=filename='/working_dir/run/ttl\\=63d/subtitles.ass':fontsdir='/working_dir/run/ttl\\=63d/fonts'",
    );
  });

  it.skipIf(!hasFfmpeg())("renders an ASS file inside a ttl=63d directory via real ffmpeg", () => {
    const dir = mkdtempSync(join(tmpdir(), "ossclip-ttl=63d-"));
    try {
      const assPath = join(dir, "subtitles.ass");
      writeFileSync(assPath, MINIMAL_ASS, "utf8");
      const expr = assFilterExpr(assPath);
      const res = spawnSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=c=black:s=320x240:d=0.1",
          "-vf",
          expr,
          "-frames:v",
          "1",
          "-f",
          "null",
          "-",
        ],
        { encoding: "utf8" },
      );
      expect(res.status, res.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
