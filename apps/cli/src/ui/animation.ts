import { isInteractive } from "../interactive/tty";
import {
  mountRenderHud,
  mountStageMonitor,
  type InkMountHandle,
  type RenderHudViewProps,
  type StageKind,
  type StageMonitorViewProps,
} from "./ink/RenderDashboardApp";

/**
 * ANSI Color & Style Helpers for final static summary banners.
 */
const ansi = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  white: "\x1b[37m",
  brightRed: "\x1b[91m",
  brightGreen: "\x1b[92m",
  brightYellow: "\x1b[93m",
  brightMagenta: "\x1b[95m",
  brightCyan: "\x1b[96m",
  brightWhite: "\x1b[97m",
};

export type StageAnimatorType = StageKind;

class InkTimerSession<P> {
  private timer: NodeJS.Timeout | null = null;
  private handle: InkMountHandle<P> | null = null;
  public startedAt = Date.now();
  public readonly isTty = isInteractive();

  public begin(
    mount: (props: P) => InkMountHandle<P>,
    readProps: () => P,
    intervalMs: number,
    onTick: () => void,
  ): void {
    if (!this.isTty) return;
    this.end();
    this.startedAt = Date.now();
    this.handle = mount(readProps());
    this.timer = setInterval(() => {
      onTick();
      this.handle?.update(readProps());
    }, intervalMs);
    this.timer.unref?.();
  }

  public push(props: P): void {
    if (this.isTty) this.handle?.update(props);
  }

  public end(onDone?: () => void): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (!this.isTty) return;
    this.handle?.unmount();
    this.handle = null;
    onDone?.();
  }
}

/**
 * Ink-backed Animated Terminal Stage / Activity Monitor.
 * Automatically becomes a no-op when stdout/stdin is non-interactive (CI, pipes).
 */
export class StageAnimator {
  private session = new InkTimerSession<StageMonitorViewProps>();
  private frameIndex = 0;

  constructor(
    private title: string,
    private subtitle: string,
    private type: StageAnimatorType = "render",
  ) {}

  private currentProps(): StageMonitorViewProps {
    return {
      type: this.type,
      title: this.title,
      subtitle: this.subtitle,
      frameIndex: this.frameIndex,
      elapsedSec: (Date.now() - this.session.startedAt) / 1000,
    };
  }

  public start(intervalMs = 160): this {
    this.session.begin(mountStageMonitor, () => this.currentProps(), intervalMs, () => {
      this.frameIndex++;
    });
    return this;
  }

  // fallow-ignore-next-line unused-class-member -- called on started StageAnimator instances across produce stages
  public update(subtitle: string): void {
    this.subtitle = subtitle;
    this.session.push(this.currentProps());
  }

  // fallow-ignore-next-line unused-class-member -- called on started StageAnimator instances across produce stages
  public stop(successMessage?: string): void {
    this.session.end(() => {
      if (successMessage) process.stdout.write(`${successMessage}\n`);
    });
  }
}

/**
 * Ink-backed Live Render HUD for Video Rendering.
 * Renders timeline progress, SMPTE timecode, FPS ticker, scene badge, and ETA.
 */
export class RenderTimelineHUD {
  private session = new InkTimerSession<RenderHudViewProps>();
  private currentProgress = 0;
  private totalDurationSec: number;
  private sceneNames: string[];
  private fps: number;
  private frameCount = 0;
  private aspect: string;

  constructor(opts: {
    totalDurationSec: number;
    sceneNames?: string[];
    fps?: number;
    aspect?: string;
  }) {
    this.totalDurationSec = Math.max(1, opts.totalDurationSec);
    this.sceneNames = opts.sceneNames ?? [];
    this.fps = opts.fps ?? 30;
    this.aspect = opts.aspect ?? "9:16";
  }

  private currentProps(): RenderHudViewProps {
    const termCols = Math.min(76, Math.max(50, (process.stdout.columns || 80) - 4));
    const barWidth = Math.max(12, Math.min(24, termCols - 32));
    return {
      progress: this.currentProgress,
      totalDurationSec: this.totalDurationSec,
      elapsedSec: Math.max(0.1, (Date.now() - this.session.startedAt) / 1000),
      fps: this.fps,
      aspect: this.aspect,
      sceneNames: this.sceneNames,
      frameCount: this.frameCount,
      barWidth,
    };
  }

  public start(): this {
    this.session.begin(mountRenderHud, () => this.currentProps(), 100, () => {
      this.frameCount++;
    });
    return this;
  }

  // fallow-ignore-next-line unused-class-member -- called via onProgress callback in stage-render.ts
  public setProgress(progress: number): void {
    this.currentProgress = Math.max(0, Math.min(1, progress));
    this.session.push(this.currentProps());
  }

  public stop(): void {
    this.session.end(() => {
      const elapsed = Math.max(0.1, (Date.now() - this.session.startedAt) / 1000);
      const totalSec = ((Date.now() - this.session.startedAt) / 1000).toFixed(1);
      const multiplier = (this.totalDurationSec / elapsed).toFixed(2);
      process.stdout.write(
        `  ${ansi.green}✓${ansi.reset} ${ansi.bold}${ansi.brightWhite}Render complete in ${totalSec}s${ansi.reset} ` +
          `(${ansi.brightGreen}${multiplier}x realtime speed${ansi.reset} · ${Math.round(this.totalDurationSec * this.fps)} frames @ ${this.fps}fps)\n`,
      );
    });
  }
}

export interface ProductionCompleteSummary {
  outPath: string;
  coverPath?: string;
  /** The `<out>.youtube.md` SEO pack, when the run wrote one (Y2). */
  youtubePath?: string;
  /** The `<out>.thumbnail.png` AI thumbnail, when the run wrote one (Y3). */
  thumbnailPath?: string;
  sourceDurationSec: number;
  outputDurationSec: number;
  sceneCount: number;
  llmProvider?: string;
  renderTimeSec?: number;
}

const PROVIDER_LABELS: Record<string, string> = {
  gemini: "Gemini 4 Hydrogen API",
  antigravity: "Google Antigravity (Gemini 4 Hydrogen)",
};

function formatProviderLabel(llmProvider?: string): string {
  if (!llmProvider) return "Local Fast-Cut Engine";
  return PROVIDER_LABELS[llmProvider] ?? llmProvider;
}

function optionalSummaryOutputLines(summary: ProductionCompleteSummary): string[] {
  const rows: string[] = [];
  if (summary.coverPath) {
    rows.push(`${ansi.bold}║${ansi.reset}  ${ansi.brightMagenta}▸ Cover:${ansi.reset}   ${ansi.white}${summary.coverPath}${ansi.reset}`);
  }
  if (summary.youtubePath) {
    rows.push(`${ansi.bold}║${ansi.reset}  ${ansi.brightRed}▸ YouTube:${ansi.reset} ${ansi.white}${summary.youtubePath}${ansi.reset}`);
  }
  if (summary.thumbnailPath) {
    rows.push(`${ansi.bold}║${ansi.reset}  ${ansi.brightYellow}▸ Thumb:${ansi.reset}   ${ansi.white}${summary.thumbnailPath}${ansi.reset}`);
  }
  return rows;
}

/**
 * Render the celebration & project stats banner.
 */
export function printProductionCompleteBanner(summary: ProductionCompleteSummary): void {
  const savedSec = Math.max(0, summary.sourceDurationSec - summary.outputDurationSec);
  const cutPct = summary.sourceDurationSec > 0
    ? Math.round((savedSec / summary.sourceDurationSec) * 100)
    : 0;
  const providerLabel = formatProviderLabel(summary.llmProvider);
  const renderRows = summary.renderTimeSec !== undefined
    ? [`${ansi.bold}║${ansi.reset}  ${ansi.brightGreen}▸ Render:${ansi.reset}  ${summary.renderTimeSec.toFixed(1)}s (${(summary.outputDurationSec / summary.renderTimeSec).toFixed(2)}x realtime export)`]
    : [];

  const box = [
    `${ansi.bold}${ansi.brightCyan}╔════════════════════════════════════════════════════════════════════════════════╗${ansi.reset}`,
    `${ansi.bold}║${ansi.reset}   ${ansi.bold}${ansi.brightYellow}🎬  MASTER REEL PRODUCED SUCCESSFULLY${ansi.reset}                                 ${ansi.bold}║${ansi.reset}`,
    `${ansi.bold}╠════════════════════════════════════════════════════════════════════════════════╣${ansi.reset}`,
    `${ansi.bold}║${ansi.reset}  ${ansi.brightCyan}▸ Video:${ansi.reset}   ${ansi.bold}${ansi.brightWhite}${summary.outPath}${ansi.reset}`,
    ...optionalSummaryOutputLines(summary),
    `${ansi.bold}║${ansi.reset}  ${ansi.green}▸ Engine:${ansi.reset}  ${ansi.bold}${ansi.brightCyan}${providerLabel}${ansi.reset} + ${ansi.brightWhite}FFmpeg${ansi.reset} + ${ansi.brightWhite}Whisper.cpp${ansi.reset}`,
    `${ansi.bold}║${ansi.reset}  ${ansi.yellow}▸ Cut:${ansi.reset}     ${ansi.bold}${summary.outputDurationSec.toFixed(1)}s${ansi.reset} (trimmed from ${summary.sourceDurationSec.toFixed(1)}s · ${ansi.green}-${cutPct}% dead air/flubs${ansi.reset})`,
    `${ansi.bold}║${ansi.reset}  ${ansi.blue}▸ Scenes:${ansi.reset}  ${ansi.bold}${summary.sceneCount}${ansi.reset} dynamic AI graphic overlay${summary.sceneCount === 1 ? "" : "s"} placed`,
    ...renderRows,
    `${ansi.bold}╚════════════════════════════════════════════════════════════════════════════════╝${ansi.reset}`,
  ];

  console.log("");
  for (const l of box) {
    console.log(l);
  }
}
