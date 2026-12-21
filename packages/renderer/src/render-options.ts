/**
 * Native FFmpeg/Skia render job options and cancellation signal.
 *
 * Replaces the legacy `@remotion/renderer` cancel-signal and Chromium
 * compositor options so `@clipyk/renderer` has zero headless-browser
 * rendering dependencies.
 */

export type RenderPhase = "bundling" | "selecting" | "rendering";

/** Callback-registration cancellation handle compatible with `ffmpeg-renderer.ts`. */
export type CancelSignal = (onCancel: () => void) => void;

export interface CancelSignalHandle {
  cancelSignal: CancelSignal;
  cancel: () => void;
}

/**
 * Create a lightweight native cancellation signal for stopping in-flight
 * FFmpeg / worker render processes cleanly on SIGINT/SIGTERM.
 */
export function makeCancelSignal(): CancelSignalHandle {
  let cancelled = false;
  const listeners = new Set<() => void>();

  const cancelSignal: CancelSignal = (onCancel) => {
    if (cancelled) {
      onCancel();
      return;
    }
    listeners.add(onCancel);
  };

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    for (const fn of listeners) {
      try {
        fn();
      } catch {
        // Best-effort cleanup across listeners
      }
    }
    listeners.clear();
  };

  return { cancelSignal, cancel };
}

export interface RenderJobOptions {
  /** Directory containing source video/media assets referenced by the production. */
  publicDir: string;
  outPath: string;
  browserExecutable?: string;
  concurrency?: number;
  ffmpegPath?: string;
  preset?: string;
  crf?: number | string;
  offthreadVideoCacheSizeInBytes?: number;
  scale?: number;
  cancelSignal?: CancelSignal;
  onPhase?: (phase: RenderPhase) => void;
  onProgress?: (fraction: number) => void;
  /** Optional output time window (in seconds) for incremental chunk rendering. */
  chunkWindow?: { startSec: number; endSec: number };
}

/** Kept as a constant export for backward compatibility with callers. */
export const DEFAULT_OFFTHREAD_VIDEO_CACHE_BYTES = 512 * 1024 * 1024;
