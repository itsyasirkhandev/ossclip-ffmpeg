import type { ReactElement } from "react";
import { render } from "ink";

export const TUI_COLORS = {
  accent: "cyan",
  highlight: "yellow",
  success: "green",
  secondary: "magenta",
  muted: "gray",
  text: "white",
} as const;

export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;
export const REEL_FRAMES = ["◐", "◓", "◑", "◒"] as const;
export const EQUALIZER_FRAMES = [
  " ▂▃▅▆▇█",
  "▂▃▅▆▇█ ",
  "▃▅▆▇█ ▂",
  "▅▆▇█ ▂▃",
  "▆▇█ ▂▃▅",
  "▇█ ▂▃▅▆",
  "█ ▂▃▅▆▇",
] as const;
export const NEURAL_FRAMES = ["◈◇◇◇", "◇◈◇◇", "◇◇◈◇", "◇◇◇◈", "◇◇◈◇", "◇◈◇◇"] as const;

const BRAILLE_WAVE = [
  "⣀",
  "⠤",
  "⠒",
  "⠊",
  "⠉",
  "⠑",
  "⠒",
  "⠤",
  "⣀",
  "⡀",
  "⠄",
  "⠂",
  "⠁",
  "⠈",
  "⠐",
  "⠠",
  "⢀",
] as const;

/** Format SMPTE timecode (HH:MM:SS:FF) from seconds and fps. */
export function formatTimecode(seconds: number, fps = 30): string {
  const safeFps = Math.max(1, Math.round(fps));
  const totalFrames = Math.max(0, Math.floor(seconds * safeFps));
  const ff = totalFrames % safeFps;
  const totalSecs = Math.floor(totalFrames / safeFps);
  const ss = totalSecs % 60;
  const totalMins = Math.floor(totalSecs / 60);
  const mm = totalMins % 60;
  const hh = Math.floor(totalMins / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

/** Build a plain-text braille wave strip for audio/render activity displays. */
export function buildWaveStrip(frame: number, width = 12): string {
  let wave = "";
  for (let i = 0; i < width; i++) {
    const phase = frame * 0.25 + i * 0.45;
    const harmonic = Math.sin(phase) * 0.65 + Math.sin(phase * 2.1 + frame * 0.1) * 0.35;
    const normalized = Math.max(0, Math.min(1, (harmonic + 1) / 2));
    const idx = Math.floor(normalized * (BRAILLE_WAVE.length - 1));
    wave += BRAILLE_WAVE[idx] ?? "⠒";
  }
  return wave;
}

/** Split a progress bar into filled and empty character counts. */
export function progressCounts(progress: number, width: number): { filled: number; empty: number } {
  const clamped = Math.max(0, Math.min(1, progress));
  const safeWidth = Math.max(4, Math.round(width));
  const filled = Math.round(clamped * safeWidth);
  return { filled, empty: safeWidth - filled };
}

/**
 * Restore stdin after Ink's async useInput cleanup runs stdin.unref() so
 * downstream readline/@clack/prompts calls keep the event loop alive.
 */
function restoreStdinAfterInk(): void {
  if (typeof process.stdin.ref === "function") {
    process.stdin.ref();
  }
  if (typeof process.stdin.pause === "function") {
    process.stdin.pause();
  }
}

/** Run a modal Ink component and resolve once it completes or cancels. */
export function runInkPrompt<T>(
  buildElement: (handlers: { onDone: (value: T) => void; onCancel: () => void }) => ReactElement,
): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    let settled = false;
    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      instance.clear();
      instance.unmount();
      // Wait one turn so React's passive useEffect cleanup (useInput -> setRawMode(false) -> stdin.unref())
      // finishes before we re-ref stdin for any downstream @clack/prompts prompt.
      setImmediate(() => {
        restoreStdinAfterInk();
        resolve(value);
      });
    };
    const instance = render(
      buildElement({
        onDone: (value) => finish(value),
        onCancel: () => finish(null),
      }),
      { exitOnCtrlC: false },
    );
    void instance.waitUntilExit().then(() => finish(null));
  });
}
