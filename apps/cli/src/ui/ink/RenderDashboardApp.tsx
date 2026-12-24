import React, { type ReactElement } from "react";
import { Box, render, Text, type Instance } from "ink";
import {
  buildWaveStrip,
  EQUALIZER_FRAMES,
  formatTimecode,
  NEURAL_FRAMES,
  progressCounts,
  REEL_FRAMES,
  SPINNER_FRAMES,
  TUI_COLORS,
} from "./theme";

export type StageKind = "audio" | "whisper" | "ai" | "render" | "master";

export interface StageMonitorViewProps {
  type: StageKind;
  title: string;
  subtitle: string;
  frameIndex: number;
  elapsedSec: number;
}

type TuiColor = (typeof TUI_COLORS)[keyof typeof TUI_COLORS];

interface StageMeta {
  readonly label: string;
  readonly color: TuiColor;
  readonly badge: string;
}

const STAGE_META_BUILDERS: Record<StageKind, (title: string, frameIndex: number) => StageMeta> = {
  ai: (title, frameIndex) => ({
    label: title,
    color: TUI_COLORS.secondary,
    badge: `[${NEURAL_FRAMES[frameIndex % NEURAL_FRAMES.length] ?? "◈◇◇◇"}]`,
  }),
  whisper: (_title, frameIndex) => ({
    label: "WHISPER ASR ENGINE",
    color: TUI_COLORS.accent,
    badge: EQUALIZER_FRAMES[frameIndex % EQUALIZER_FRAMES.length] ?? " ▂▃▅▆▇█",
  }),
  audio: (_title, frameIndex) => ({
    label: "AUDIO OSCILLOSCOPE",
    color: TUI_COLORS.highlight,
    badge: `[${buildWaveStrip(frameIndex, 12)}]`,
  }),
  master: (_title, frameIndex) => ({
    label: "MASTERING AUDIO",
    color: TUI_COLORS.success,
    badge: SPINNER_FRAMES[frameIndex % SPINNER_FRAMES.length] ?? "⠋",
  }),
  render: (title, frameIndex) => ({
    label: title,
    color: TUI_COLORS.accent,
    badge: REEL_FRAMES[frameIndex % REEL_FRAMES.length] ?? "◐",
  }),
};

function StageMonitorView({
  type,
  title,
  subtitle,
  frameIndex,
  elapsedSec,
}: StageMonitorViewProps) {
  const meta = STAGE_META_BUILDERS[type](title, frameIndex);
  const spinner = SPINNER_FRAMES[frameIndex % SPINNER_FRAMES.length] ?? "⠋";
  const maxWidth = Math.max(20, (process.stdout.columns || 80) - 2);

  return (
    <Box width={maxWidth} flexDirection="row">
      <Box flexShrink={0}>
        <Text color={meta.color}>{spinner} </Text>
        <Text bold color={meta.color}>
          {meta.label}
        </Text>
        <Text> </Text>
        <Text color={TUI_COLORS.accent}>{meta.badge}</Text>
        <Text color={TUI_COLORS.muted}> · </Text>
      </Box>
      <Box flexShrink={1}>
        <Text color={TUI_COLORS.text} wrap="truncate-end">
          {subtitle}
        </Text>
      </Box>
      <Box flexShrink={0}>
        <Text color={TUI_COLORS.muted}> ({elapsedSec.toFixed(1)}s)</Text>
      </Box>
    </Box>
  );
}

export interface RenderHudViewProps {
  progress: number;
  totalDurationSec: number;
  elapsedSec: number;
  fps: number;
  aspect: string;
  sceneNames: readonly string[];
  frameCount: number;
  barWidth?: number;
}

function activeSceneLabel(sceneNames: readonly string[], progress: number): string {
  if (sceneNames.length === 0) return "Main Composition";
  const idx = Math.min(sceneNames.length - 1, Math.floor(progress * sceneNames.length));
  const name = sceneNames[idx] ?? "Scene";
  return `Scene ${idx + 1}/${sceneNames.length}: ${name}`;
}

function computeRenderMetrics(props: RenderHudViewProps) {
  const clamped = Math.max(0, Math.min(1, props.progress));
  const safeElapsed = Math.max(0.1, props.elapsedSec);
  const safeDuration = Math.max(1, props.totalDurationSec);
  const totalFrames = Math.round(safeDuration * props.fps);
  const renderedFrames = Math.round(clamped * totalFrames);
  return {
    totalFrames,
    renderedFrames,
    renderFps: (renderedFrames / safeElapsed).toFixed(1),
    realtimeMultiplier: (renderedFrames / (safeElapsed * props.fps)).toFixed(2),
    etaSec:
      clamped > 0.02 ? `${Math.max(0, (safeElapsed / clamped) * (1 - clamped)).toFixed(1)}s` : "…",
    currentTimecode: formatTimecode(clamped * safeDuration, props.fps),
    totalTimecode: formatTimecode(safeDuration, props.fps),
    reel: REEL_FRAMES[props.frameCount % REEL_FRAMES.length] ?? "◐",
    wave: buildWaveStrip(props.frameCount, 12),
    pct: (clamped * 100).toFixed(1).padStart(5, " "),
    bar: progressCounts(clamped, props.barWidth ?? 24),
    sceneLabel: activeSceneLabel(props.sceneNames, clamped),
  };
}

function RenderHudView(props: RenderHudViewProps) {
  const m = computeRenderMetrics(props);
  const maxWidth = Math.min(76, Math.max(24, (process.stdout.columns || 80) - 2));
  return (
    <Box
      width={maxWidth}
      flexDirection="column"
      borderStyle="round"
      borderColor={TUI_COLORS.accent}
      paddingX={2}
    >
      <Box justifyContent="space-between" flexWrap="wrap">
        <Text bold color={TUI_COLORS.accent}>
          FFMPEG RENDER ENGINE
        </Text>
        <Box>
          <Text color={TUI_COLORS.secondary}>{props.aspect}</Text>
          <Text color={TUI_COLORS.muted}> │ </Text>
          <Text color={TUI_COLORS.success}>{m.realtimeMultiplier}x Speed</Text>
        </Box>
      </Box>
      <Box flexWrap="wrap">
        <Text color={TUI_COLORS.highlight}>{m.reel} </Text>
        <Text bold color={TUI_COLORS.accent}>
          {m.currentTimecode}
        </Text>
        <Text color={TUI_COLORS.muted}> / {m.totalTimecode}</Text>
      </Box>
      <Box flexWrap="wrap">
        <Text bold color={TUI_COLORS.text}>
          V1:{" "}
        </Text>
        <Text color={TUI_COLORS.accent}>{"█".repeat(m.bar.filled)}</Text>
        <Text color={TUI_COLORS.muted}>{"░".repeat(m.bar.empty)}</Text>
        <Text bold color={TUI_COLORS.highlight}>
          {" "}
          {m.pct}%
        </Text>
        <Text color={TUI_COLORS.muted}>
          {" "}
          │ Frame {m.renderedFrames}/{m.totalFrames}
        </Text>
      </Box>
      <Box flexWrap="wrap">
        <Text bold color={TUI_COLORS.text}>
          A1:{" "}
        </Text>
        <Text color={TUI_COLORS.highlight}>[{m.wave}]</Text>
        <Text color={TUI_COLORS.muted}> │ {m.renderFps}fps │ ETA </Text>
        <Text color={TUI_COLORS.highlight}>{m.etaSec}</Text>
      </Box>
      <Box>
        <Text color={TUI_COLORS.muted}>Scene: </Text>
        <Text color={TUI_COLORS.secondary} wrap="truncate-end">
          {m.sceneLabel}
        </Text>
      </Box>
    </Box>
  );
}

export interface InkMountHandle<P> {
  update: (props: P) => void;
  unmount: () => void;
}

function mountInkView<P>(renderEl: (props: P) => ReactElement, initialProps: P): InkMountHandle<P> {
  const instance: Instance = render(renderEl(initialProps), { exitOnCtrlC: false });
  return {
    update: (props) => instance.rerender(renderEl(props)),
    unmount: () => {
      instance.clear();
      instance.unmount();
    },
  };
}

export function mountStageMonitor(
  initialProps: StageMonitorViewProps,
): InkMountHandle<StageMonitorViewProps> {
  return mountInkView((props) => <StageMonitorView {...props} />, initialProps);
}

export function mountRenderHud(
  initialProps: RenderHudViewProps,
): InkMountHandle<RenderHudViewProps> {
  return mountInkView((props) => <RenderHudView {...props} />, initialProps);
}
