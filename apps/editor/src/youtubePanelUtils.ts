export interface YoutubeChapterInfo {
  atSec: number;
  title: string;
}

/** Core's TitleAngleSchema values, spelled locally (the schema-bounds
 * posture below: importing core would drag node built-ins into the bundle). */
export type TitleAngle = "browse" | "search" | "benefit" | "alt";

export interface YoutubePackInfo {
  titles: string[];
  /** Parallel to titles (prompt v2). Absent on packs approved before it. */
  titleAngles?: TitleAngle[];
  description: string;
  hashtags: string[];
  tags: string[];
  chapters?: YoutubeChapterInfo[];
  /** Prompt-v2 optional extras — absent means the model never emitted them
   * (pre-v2 pack), and the panel hides what does not exist. */
  hook60?: string;
  linkedinPost?: string;
  communityPost?: string;
}

export interface YoutubeInfo {
  available: boolean;
  reason?: "no-pack";
  pack: YoutubePackInfo | null;
  mdPath: string | null;
}

/**
 * Schema bounds, hardcoded to match YoutubePackSchema — the ThumbnailPanel's
 * OVERLAY_CHAR_CAP posture: core's producer surface pulls node built-ins, so
 * importing the schema here would drag them into the Vite bundle. The server
 * re-validates (and re-trims) regardless, so drift costs a stale hint, never
 * a bad pack.
 */
export const TITLES_MIN = 3;
export const TITLES_MAX = 5;
/** YouTube's hard cap on the tags field, counted over the comma-joined text
 * (YOUTUBE_TAGS_LIMIT / trimTagsToLimit in core). */
export const TAGS_CHAR_LIMIT = 500;

/**
 * One space-separated line → the hashtags array the server stores. Pure so
 * the normalization matrix is testable without a mount: empty entries drop,
 * a missing leading `#` is prepended (formatYoutubeMarkdown's ensure-# rule,
 * applied at input time so the stored pack already carries it), and a bare
 * `#` with no word is noise, not a hashtag.
 */
export function hashtagsFromLine(line: string): string[] {
  return line
    .split(/\s+/)
    .filter((t) => t.replace(/^#+/, "").length > 0)
    .map((t) => (t.startsWith("#") ? t : `#${t}`));
}

/** The array back as the editable line — `#` ensured, one space between. */
export function hashtagsToLine(hashtags: string[]): string {
  return hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
}

/** One comma-separated line → the tags array: trimmed, empties dropped. */
export function tagsFromLine(line: string): string[] {
  return line
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

/** The array back as the editable line — YouTube's own comma spelling. */
export function tagsToLine(tags: string[]): string {
  return tags.join(", ");
}

/**
 * The live budget the counter shows: the NORMALIZED comma-joined length,
 * exactly what trimTagsToLimit measures server-side — counting the raw line
 * would let stray whitespace inflate the number past what actually counts.
 */
export function tagsBudgetUsed(line: string): number {
  return tagsToLine(tagsFromLine(line)).length;
}

/** 125 → "2:05" — YouTube's chapter-list spelling (core's chapterStamp). */
export function chapterStampLabel(sec: number): string {
  const whole = Math.max(0, Math.floor(sec));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** How a title's angle spells next to its input — core's ANGLE_LABELS
 * bracket form, so panel and markdown agree on the vocabulary. */
export function angleLabel(angle: TitleAngle): string {
  const names: Record<TitleAngle, string> = {
    browse: "Browse",
    search: "Search",
    benefit: "Benefit",
    alt: "Alt",
  };
  return `[${names[angle]}]`;
}

/** The plain sentence an unavailable panel shows instead of controls — the
 * thumbnail panel's unavailableMessage posture, with one reason to name. */
export const NO_PACK_MESSAGE =
  "This run never generated YouTube metadata. Run produce with --youtube (and an " +
  "LLM provider) once — the pack lands here afterwards.";
