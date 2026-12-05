export interface PublishIntegrationInfo {
  id: string;
  provider: string;
  name: string;
  /** The caption the publish WOULD use (authored-else-derived, server-side). */
  caption: string;
  /** The platform's video duration cap in seconds; null/absent = no cap
   * (core's PLATFORM_DURATION_CAPS_SEC, resolved server-side). */
  durationCapSec?: number | null;
}

export interface PublishReceiptInfo {
  backend: string;
  postIds: string[];
  publishedAt: string;
  when: { kind: "now" } | { kind: "at"; iso: string };
  targets: Array<{ id: string; provider: string; name: string }>;
}

export interface PublishInfo {
  configured: boolean;
  reachable?: boolean;
  reason?: string;
  integrations?: PublishIntegrationInfo[];
  packAvailable?: boolean;
  outPathExists?: boolean;
  /** The finished render's duration in seconds; null when the server could
   * not probe it (the panel then skips the pre-flight gray-out — the server
   * still refuses over-cap channels on POST). */
  durationSec?: number | null;
  receipt?: PublishReceiptInfo | null;
}

/**
 * Platform caption caps, hardcoded to match core's CAPTION_CAPS — the
 * YoutubePanel schema-bounds posture: importing core would drag node
 * built-ins into the Vite bundle, and the server re-caps regardless, so
 * drift costs a stale counter, never an over-long post.
 */
const PANEL_CAPTION_CAPS: Record<string, number> = {
  x: 280,
  linkedin: 1500,
  instagram: 2200,
  tiktok: 2200,
  facebook: 2200,
  youtube: 5000,
};

export function panelCaptionCap(provider: string): number {
  return PANEL_CAPTION_CAPS[provider] ?? 1500;
}

/**
 * YouTube's privacy statuses, hardcoded to match the CLI's YOUTUBE_PRIVACIES
 * (`--youtube-privacy`) for the PANEL_CAPTION_CAPS reason — importing the CLI
 * would drag node built-ins into the Vite bundle. The server re-parses this
 * with zod against its own list, so drift costs a 400, never a wrong privacy.
 * Ordered private-first: it is both the default and the safe one.
 */
export const PANEL_YOUTUBE_PRIVACIES = ["private", "unlisted", "public"] as const;
export type PanelYoutubePrivacy = (typeof PANEL_YOUTUBE_PRIVACIES)[number];

/**
 * The one-line consequence shown under the selector, or null when there is
 * nothing to warn about. Public is the only status that reaches an audience
 * the moment the post lands, and the safe default (postiz.ts's own comment:
 * `type: p.youtubePrivacy ?? "private"`) is only a real safety if choosing
 * past it is deliberate — so the panel says what "public" means rather than
 * offering it silently. Pure so the matrix is testable without a mount.
 */
export function youtubePrivacyNote(privacy: PanelYoutubePrivacy): string | null {
  return privacy === "public"
    ? "Public goes live immediately and straight to subscribers' feeds."
    : null;
}

/** The plain sentences the panel's blocked states show instead of controls. */
export const NOT_CONFIGURED_MESSAGE =
  "Publishing goes through your own self-hosted Postiz instance (postiz.com): set " +
  '"postizUrl" in ~/.ossclip/config.json and OSSCLIP_POSTIZ_API_KEY in ~/.ossclip/.env, ' +
  "then restart the editor.";
export const NO_PACK_MESSAGE =
  "No captions to post yet. Run produce with --youtube (or approve a pack in the SEO " +
  "panel) so publish has copy to send.";
export const NO_RENDER_MESSAGE = "No finished render to publish yet. Render first.";

/** Seconds → "5:20" — mirrors the CLI's formatMinSec, hardcoded for the same
 * reason as PANEL_CAPTION_CAPS (importing the CLI would drag node built-ins
 * into the Vite bundle). */
export function formatMinSec(sec: number): string {
  const whole = Math.round(sec);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** GET /api/publish/progress's payload — where the in-flight POST is
 * (edit.ts keeps it current from the encode's ffmpeg progress stream). */
export interface PublishProgressInfo {
  phase: "encoding" | "uploading";
  pct: number | null;
  etaSec: number | null;
  speed: number | null;
  /** The delivery file being encoded — a size-capped publish runs two
   * sequential encodes, so pct restarts mid-publish and only the file name
   * says why. Optional: an older server omits it. */
  file?: string | null;
}

/**
 * What the busy button (and the progress line) says: live percent + ETA
 * while the delivery encode runs, "Uploading…" once it hands off, and the
 * old static line whenever the server has nothing — a cache hit or a
 * skip-plan publish never enters the encoding phase, and a poll that hasn't
 * answered yet must not look like one that failed. Pure so the matrix is
 * testable without a mount.
 */
export function publishBusyLabel(progress: PublishProgressInfo | null): string {
  if (progress === null) return "Encoding & publishing…";
  if (progress.phase === "uploading") return "Uploading…";
  const pct = progress.pct !== null ? `${progress.pct}%` : "…";
  const eta = progress.etaSec !== null ? ` · ~${formatMinSec(progress.etaSec)} left` : "";
  // Name the file when the server says which one — a size-capped publish
  // encodes two, and a percent that resets to 0 mid-publish reads as a hang
  // without the name explaining the restart.
  const file = progress.file != null ? ` ${progress.file}` : "";
  return `Encoding${file} ${pct}${eta}`;
}

/**
 * The chip's over-cap annotation, or null when the channel can take the
 * video. Unknown duration or an uncapped platform is null too — a gray-out
 * on a guess would block a publish the server would have accepted. Pure so
 * the matrix is testable without a mount.
 */
export function overCapNote(
  durationSec: number | null | undefined,
  capSec: number | null | undefined,
): string | null {
  if (typeof durationSec !== "number" || typeof capSec !== "number") return null;
  // Strictly over — a video exactly at the cap is what the cap permits.
  if (durationSec <= capSec) return null;
  return `video ${formatMinSec(durationSec)} > ${formatMinSec(capSec)} cap`;
}

/**
 * The collapsed advisory line above the grounding-note list. One regenerate
 * produced ~45 `⚠ grounding: …` lines and drowned the panel (2026-08-29
 * screenshot) — the COUNT is the signal, the list is on demand. Pure so the
 * singular/plural matrix is testable without a mount.
 */
export function regenNotesSummary(count: number): string {
  return `⚠ ${count} word${count === 1 ? "" : "s"} not in the take`;
}

/** `<input type="datetime-local">`'s value → the ISO the server validates.
 * Pure so the empty/garbage matrix is testable without a mount. */
export function scheduleIso(local: string): string | null {
  if (local.trim().length === 0) return null;
  const ms = Date.parse(local);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/**
 * `<input type="datetime-local">` wants LOCAL wall-clock text, not an ISO
 * string — `toISOString()` here would silently shift the user's slot by their
 * UTC offset. Built from the local getters for that reason.
 */
export function toLocalInputValue(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

/** The two slots worth one click; the picker covers everything else. */
export const SCHEDULE_PRESETS: Array<{ label: string; at: (now: Date) => string }> = [
  { label: "In an hour", at: (now) => toLocalInputValue(new Date(now.getTime() + 3600_000)) },
  {
    label: "Tomorrow 9am",
    at: (now) => {
      const d = new Date(now);
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
      return toLocalInputValue(d);
    },
  },
];
