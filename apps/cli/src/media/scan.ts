import { extname, resolve } from "node:path";
import { existsSync, readdirSync, statSync, type Dirent } from "node:fs";

const VIDEO_EXTS = new Set([".mp4", ".mov", ".mkv", ".webm", ".avi", ".flv"]);
const AUDIO_EXTS = new Set([".wav", ".mp3", ".m4a", ".flac", ".aac", ".ogg"]);

interface VideoEntry {
  path: string;
  label: string;
  mtime: number;
}

function buildVideoEntry(dir: string, entry: Dirent, seen: Set<string>): VideoEntry | null {
  if (!entry.isFile()) return null;
  if (!VIDEO_EXTS.has(extname(entry.name).toLowerCase())) return null;
  const full = resolve(dir, entry.name);
  if (seen.has(full)) return null;
  seen.add(full);
  const st = statSync(full);
  const dateStr = st.mtime.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return { path: full, label: `${entry.name} (${dateStr})`, mtime: st.mtimeMs };
}

function scanVideoDir(dir: string, seen: Set<string>, results: VideoEntry[]): void {
  if (!existsSync(dir)) return;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const item = buildVideoEntry(dir, entry, seen);
      if (item) results.push(item);
    }
  } catch {
    // Ignore unreadable dirs
  }
}

/** Find video files in candidate directories, newest first. */
export function scanVideos(dirs: string[]): Array<{ path: string; label: string; mtime: number }> {
  const seen = new Set<string>();
  const results: VideoEntry[] = [];
  for (const dir of dirs) scanVideoDir(dir, seen, results);
  return results.toSorted((a, b) => b.mtime - a.mtime);
}

/** Find audio files in a folder, prioritizing _enhanced files. */
export function scanAudios(
  dir: string,
  baseName: string,
): Array<{ path: string; label: string; hint?: string }> {
  if (!existsSync(dir)) return [];
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    const audios: Array<{ path: string; label: string; hint?: string; score: number }> = [];

    for (const e of entries) {
      if (!e.isFile()) continue;
      const ext = extname(e.name).toLowerCase();
      if (AUDIO_EXTS.has(ext)) {
        const full = resolve(dir, e.name);
        const lower = e.name.toLowerCase();
        let score = 0;
        let hint: string | undefined;

        if (lower.includes(`${baseName.toLowerCase()}_enhanced`)) {
          score = 100;
          hint = "enhanced audio (recommended)";
        } else if (lower.includes("enhanced")) {
          score = 50;
          hint = "enhanced audio";
        } else if (lower.includes(`${baseName.toLowerCase()}_audio`)) {
          score = 10;
          hint = "original extracted audio";
        }

        audios.push({ path: full, label: e.name, hint, score });
      }
    }

    return audios.toSorted((a, b) => b.score - a.score);
  } catch {
    return [];
  }
}
