export type ThumbnailReason =
  | "no-youtube"
  | "no-portrait"
  | "no-key"
  | "portrait-missing"
  | "skip-file"
  | "never-generated";

/** The server's portrait-precedence vocabulary (portrait-override.ts),
 * restated — the editor ships as a built page and cannot import CLI source. */
export type PortraitSource = "override" | "flag" | "config";

export interface PortraitInfo {
  url: string;
  source: PortraitSource;
}

export interface ThumbnailInfo {
  status: "ready" | "skipped" | "unavailable";
  reason?: ThumbnailReason;
  concept: { scene: string; overlayText: string; styleNotes: string } | null;
  imageUrl: string | null;
  model: string;
  /** The face a render would use — null when none resolved (or on a pre-swap
   * server, whose response simply lacks the key). */
  portrait?: PortraitInfo | null;
}

/** The swap strip's source label, pure so the three-row table needs no
 * mount. "flag"/"config" both read as the default headshot to the user —
 * the distinction that matters in the UI is override vs not. */
export function portraitSourceLabel(source: PortraitSource): string {
  switch (source) {
    case "override":
      return "Project override";
    case "flag":
    case "config":
      return "Your default portrait";
    default: {
      const exhaustive: never = source;
      return exhaustive;
    }
  }
}

/**
 * `data:image/png;base64,AAAA…` → the POST body shape — pure so the
 * FileReader plumbing is testable without a File. Null for anything that is
 * not a base64 data URL (FileReader.readAsDataURL only ever produces one,
 * so null here means a reader bug, not a user error).
 */
export function parsePortraitDataUrl(dataUrl: string): { data: string; mimeType: string } | null {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
  return match ? { mimeType: match[1]!, data: match[2]! } : null;
}

/**
 * The plain sentence an unavailable panel shows instead of controls. Pure so
 * the reason table is testable without a mount, matching the server's reason
 * vocabulary (thumbnail-panel.ts) one for one.
 */
export function unavailableMessage(reason: ThumbnailReason | undefined): string {
  switch (reason) {
    case "no-youtube":
      return (
        "This project was produced without the YouTube pack. The AI thumbnail needs " +
        '--youtube. Run produce with it (or set "youtube": true in ' +
        "~/.clipyk/config.json) and render once."
      );
    case "no-portrait":
      return (
        "No portrait photo is configured. The thumbnail uses it as the likeness " +
        'reference. Set "portrait" in ~/.clipyk/config.json or run produce with ' +
        "--portrait <path>."
      );
    case "no-key":
      return "GEMINI_API_KEY is not set in the environment the edit server runs in.";
    case "portrait-missing":
      return "The configured portrait photo no longer exists on disk.";
    default:
      return "The AI thumbnail is unavailable for this project.";
  }
}

/**
 * The character budget hint for the overlay field. Hardcoded to match
 * ThumbnailConceptSchema's cappedText(60) — the schema lives outside core's
 * browser-safe surface (thumbnail.ts pulls node:crypto), so importing it
 * here would drag node built-ins into the Vite bundle. The server re-caps
 * regardless, so drift costs a stale hint, never a bad thumbnail.
 */
export const OVERLAY_CHAR_CAP = 60;
