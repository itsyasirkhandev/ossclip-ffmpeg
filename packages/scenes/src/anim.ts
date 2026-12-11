import React from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { CSSProperties } from "react";

/**
 * When true, a container-level entrance (TransitionWrapper or EntranceWrapper)
 * owns the cue's arrival, so inner useEnter() hooks return 1 immediately
 * instead of stacking a second entrance on top.
 */
export const EnterGateContext = React.createContext(false);

/**
 * Entrance progress 0→1, scene-local (components are mounted inside a
 * <Sequence> per cue, so frame 0 === the cue's start).
 */
export function useEnter(delayFrames = 0): number {
  const gated = React.useContext(EnterGateContext);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (gated) return 1;
  return enterProgress(frame, fps, delayFrames);
}

/**
 * Non-uniform shrinking stagger delay (in frames at 30fps) so lists read as
 * an organic wave rather than a metronome and finish within ~300ms.
 * Items beyond index 4 arrive together with item 4.
 */
const STAGGER_FRAMES = [0, 3, 5, 7, 8] as const;
export function staggerFrames(index: number, baseDelay = 0): number {
  const clamped = Math.max(0, Math.min(index, STAGGER_FRAMES.length - 1));
  return baseDelay + STAGGER_FRAMES[clamped]!;
}

function enterFrames(fps: number): number {
  return Math.round(fps * 0.5);
}

export function enterProgress(frame: number, fps: number, delayFrames = 0): number {
  return spring({
    frame: frame - delayFrames,
    fps,
    config: { damping: 200, stiffness: 130 },
    durationInFrames: enterFrames(fps),
  });
}

export function rise(progress: number, px = 26): CSSProperties {
  return { opacity: progress, transform: `translateY(${(1 - progress) * px}px)` };
}

export function pop(progress: number): CSSProperties {
  return { opacity: progress, transform: `scale(${0.9 + 0.1 * progress})` };
}
