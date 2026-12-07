import { z } from "zod/v4";

export const ChapterSchema = z.object({
  startSec: z.number().finite().nonnegative(),
  title: z.string().trim().min(1),
});
export type Chapter = z.infer<typeof ChapterSchema>;

export const ChaptersFileSchema = z.object({
  chapters: z.array(ChapterSchema),
});
export type ChaptersFile = z.infer<typeof ChaptersFileSchema>;

export interface ChapterValidationResult {
  valid: boolean;
  warnings: string[];
}

const MIN_YOUTUBE_CHAPTERS = 3;
const MIN_YOUTUBE_CHAPTER_SPACING_SEC = 10;

function formatTimestamp(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatYouTubeChapters(chapters: readonly Chapter[]): string {
  if (chapters.length === 0) return "";
  const sorted = [...chapters].sort((a, b) => a.startSec - b.startSec);
  return sorted
    .map((chapter) => `${formatTimestamp(chapter.startSec)} ${chapter.title.trim()}`)
    .join("\n");
}

function checkChapterTitle(chapter: Chapter, index: number, warnings: string[]): void {
  if (chapter.title.trim().length === 0) {
    warnings.push(`Chapter ${index + 1} has an empty title.`);
  }
}

function checkChapterSpacing(
  prev: Chapter,
  curr: Chapter,
  index: number,
  warnings: string[],
): void {
  if (curr.startSec <= prev.startSec) {
    warnings.push(
      `Chapter ${index + 1} ("${curr.title}") must be strictly ascending (${curr.startSec}s <= ${prev.startSec}s).`,
    );
    return;
  }
  const diff = curr.startSec - prev.startSec;
  if (diff < MIN_YOUTUBE_CHAPTER_SPACING_SEC) {
    warnings.push(
      `Chapter ${index + 1} ("${curr.title}") is less than ${MIN_YOUTUBE_CHAPTER_SPACING_SEC}s after "${prev.title}" (${diff.toFixed(1)}s).`,
    );
  }
}

export function validateYouTubeChapters(
  chapters: readonly Chapter[],
): ChapterValidationResult {
  const warnings: string[] = [];

  if (chapters.length < MIN_YOUTUBE_CHAPTERS) {
    warnings.push(
      `YouTube requires at least ${MIN_YOUTUBE_CHAPTERS} chapters (got ${chapters.length}).`,
    );
  }

  const first = chapters[0];
  if (first !== undefined && first.startSec !== 0) {
    warnings.push(
      `First chapter must start at 00:00 (got ${formatTimestamp(first.startSec)}).`,
    );
  }

  for (let i = 0; i < chapters.length; i++) {
    const curr = chapters[i];
    if (curr === undefined) continue;
    checkChapterTitle(curr, i, warnings);
    const prev = i > 0 ? chapters[i - 1] : undefined;
    if (prev !== undefined) {
      checkChapterSpacing(prev, curr, i, warnings);
    }
  }

  return {
    valid: warnings.length === 0,
    warnings,
  };
}

export function extractChapterBoundaries(chapters: readonly Chapter[]): number[] {
  return Array.from(new Set(chapters.map((chapter) => chapter.startSec))).sort(
    (a, b) => a - b,
  );
}
