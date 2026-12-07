import { describe, expect, it } from "vitest";
import {
  ChapterSchema,
  ChaptersFileSchema,
  extractChapterBoundaries,
  formatYouTubeChapters,
  validateYouTubeChapters,
  type Chapter,
} from "./chapters";

describe("chapters", () => {
  describe("schemas", () => {
    it("parses valid chapters file and trims titles", () => {
      const parsed = ChaptersFileSchema.parse({
        chapters: [
          { startSec: 0, title: "  Intro  " },
          { startSec: 84, title: "Setup" },
          { startSec: 3902, title: "Wrap-up" },
        ],
      });
      expect(parsed.chapters).toEqual([
        { startSec: 0, title: "Intro" },
        { startSec: 84, title: "Setup" },
        { startSec: 3902, title: "Wrap-up" },
      ]);
    });

    it("rejects negative timestamps and blank titles", () => {
      expect(ChapterSchema.safeParse({ startSec: -1, title: "Bad" }).success).toBe(false);
      expect(ChapterSchema.safeParse({ startSec: 0, title: "   " }).success).toBe(false);
    });
  });

  describe("formatYouTubeChapters", () => {
    it("formats MM:SS and H:MM:SS timestamps", () => {
      const chapters: Chapter[] = [
        { startSec: 0, title: "Intro" },
        { startSec: 84, title: "Installing dependencies" },
        { startSec: 3902, title: "Production deployment" },
      ];
      expect(formatYouTubeChapters(chapters)).toBe(
        [
          "00:00 Intro",
          "01:24 Installing dependencies",
          "1:05:02 Production deployment",
        ].join("\n"),
      );
    });

    it("sorts unsorted chapters and floors fractional seconds", () => {
      const chapters: Chapter[] = [
        { startSec: 84.9, title: "Second" },
        { startSec: 0.4, title: "First" },
      ];
      expect(formatYouTubeChapters(chapters)).toBe("00:00 First\n01:24 Second");
    });

    it("returns an empty string for empty chapters", () => {
      expect(formatYouTubeChapters([])).toBe("");
    });
  });

  describe("validateYouTubeChapters", () => {
    it("accepts valid YouTube chapters", () => {
      const chapters: Chapter[] = [
        { startSec: 0, title: "Intro" },
        { startSec: 15, title: "Demo" },
        { startSec: 45, title: "Outro" },
      ];
      const result = validateYouTubeChapters(chapters);
      expect(result.valid).toBe(true);
      expect(result.warnings).toEqual([]);
    });

    it("warns when fewer than 3 chapters are provided", () => {
      const result = validateYouTubeChapters([
        { startSec: 0, title: "Intro" },
        { startSec: 20, title: "End" },
      ]);
      expect(result.valid).toBe(false);
      expect(result.warnings.some((w) => w.includes("at least 3 chapters"))).toBe(true);
    });

    it("warns when the first chapter does not start at 0", () => {
      const result = validateYouTubeChapters([
        { startSec: 5, title: "Late start" },
        { startSec: 20, title: "Middle" },
        { startSec: 40, title: "End" },
      ]);
      expect(result.valid).toBe(false);
      expect(result.warnings.some((w) => w.includes("00:00"))).toBe(true);
    });

    it("warns when consecutive chapters are less than 10s apart", () => {
      const result = validateYouTubeChapters([
        { startSec: 0, title: "Intro" },
        { startSec: 8, title: "Too soon" },
        { startSec: 30, title: "Outro" },
      ]);
      expect(result.valid).toBe(false);
      expect(result.warnings.some((w) => w.includes("less than 10s"))).toBe(true);
    });

    it("warns when timestamps are not strictly ascending", () => {
      const result = validateYouTubeChapters([
        { startSec: 0, title: "Intro" },
        { startSec: 30, title: "Middle" },
        { startSec: 30, title: "Duplicate" },
        { startSec: 25, title: "Backwards" },
      ]);
      expect(result.valid).toBe(false);
      expect(result.warnings.filter((w) => w.includes("strictly ascending"))).toHaveLength(2);
    });
  });

  describe("extractChapterBoundaries", () => {
    it("returns sorted unique startSec boundaries", () => {
      const chapters: Chapter[] = [
        { startSec: 120, title: "Deep dive" },
        { startSec: 0, title: "Intro" },
        { startSec: 45, title: "Overview" },
        { startSec: 45, title: "Duplicate boundary" },
      ];
      expect(extractChapterBoundaries(chapters)).toEqual([0, 45, 120]);
    });
  });
});
