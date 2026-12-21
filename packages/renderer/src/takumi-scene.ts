import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import {
  measure,
  render,
  renderSvg,
  type CssInput,
  type MeasuredNode,
  type RenderInput,
} from "takumi-js";

export type TakumiEmojiOption =
  | boolean
  | "twemoji"
  | "blobmoji"
  | "noto"
  | "openmoji"
  | "fluent"
  | "fluentFlat"
  | "from-font";

export interface TakumiRenderOptions {
  readonly width: number;
  readonly height: number;
  /** Optional CSS stylesheet(s) applied before rendering. */
  readonly css?: CssInput | readonly CssInput[];
  /** Device pixel ratio (default: 1). */
  readonly devicePixelRatio?: number;
  /**
   * Emoji rendering mode (default: `true`, which uses `"twemoji"`).
   * Pass a specific set (`"twemoji"`, `"noto"`, `"fluent"`, `"fluentFlat"`, `"blobmoji"`, `"openmoji"`, `"from-font"`) or `false` to disable.
   */
  readonly emoji?: TakumiEmojiOption;
}

export interface DrawTakumiOptions extends TakumiRenderOptions {
  /** Destination X coordinate on the target Skia canvas (default: 0). */
  readonly x?: number;
  /** Destination Y coordinate on the target Skia canvas (default: 0). */
  readonly y?: number;
  /** Composite opacity in [0..1] (default: 1). */
  readonly opacity?: number;
}

type ResolvedTakumiEmoji =
  | "twemoji"
  | "blobmoji"
  | "noto"
  | "openmoji"
  | "fluent"
  | "fluentFlat"
  | "from-font"
  | false;

function resolveTakumiEmoji(emoji: TakumiEmojiOption | undefined): ResolvedTakumiEmoji {
  if (emoji === undefined || emoji === true) return "twemoji";
  return emoji;
}

function buildBaseTakumiOptions(opts: TakumiRenderOptions) {
  return {
    width: Math.max(1, Math.round(opts.width)),
    height: Math.max(1, Math.round(opts.height)),
    css: opts.css,
    emoji: resolveTakumiEmoji(opts.emoji),
  };
}

async function renderTakumiBuffer(
  element: RenderInput,
  opts: TakumiRenderOptions,
  format: "raw" | "png",
): Promise<Uint8Array> {
  const base = { ...buildBaseTakumiOptions(opts), devicePixelRatio: opts.devicePixelRatio };
  const buf =
    format === "raw"
      ? await render(element, { ...base, format: "raw" })
      : await render(element, { ...base, format: "png" });
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * Render a declarative JSX, HTML+Tailwind, or Takumi node tree directly into a
 * raw RGBA pixel buffer (`width * height * 4` bytes) in Rust without a browser.
 */
export function renderTakumiRgba(
  element: RenderInput,
  opts: TakumiRenderOptions,
): Promise<Uint8Array> {
  return renderTakumiBuffer(element, opts, "raw");
}

/** Render a declarative JSX, HTML+Tailwind, or Takumi node tree into a PNG buffer. */
export function renderTakumiPng(
  element: RenderInput,
  opts: TakumiRenderOptions,
): Promise<Uint8Array> {
  return renderTakumiBuffer(element, opts, "png");
}

/** Render a declarative JSX, HTML+Tailwind, or Takumi node tree into an SVG document string. */
export function renderTakumiSvg(element: RenderInput, opts: TakumiRenderOptions): Promise<string> {
  return renderSvg(element, buildBaseTakumiOptions(opts));
}

/** Lay out a Takumi JSX/HTML element in Rust without painting and return exact box metrics. */
export function measureTakumiNode(
  element: RenderInput,
  opts: TakumiRenderOptions,
): Promise<MeasuredNode> {
  return measure(element, buildBaseTakumiOptions(opts));
}

/**
 * Rasterize a Takumi JSX/HTML component in Rust and alpha-composite it onto an
 * `@napi-rs/canvas` 2D context at `(x, y)` (preserving existing background layers).
 */
export async function drawTakumiToCanvas(
  ctx: SKRSContext2D,
  element: RenderInput,
  opts: DrawTakumiOptions,
): Promise<void> {
  const { width, height } = buildBaseTakumiOptions(opts);
  const rgba = await renderTakumiRgba(element, {
    width,
    height,
    css: opts.css,
    devicePixelRatio: opts.devicePixelRatio,
    emoji: opts.emoji,
  });

  const layer = createCanvas(width, height);
  const layerCtx = layer.getContext("2d");
  const imgData = layerCtx.createImageData(width, height);
  imgData.data.set(rgba);
  layerCtx.putImageData(imgData, 0, 0);

  ctx.save();
  if (opts.opacity !== undefined) {
    ctx.globalAlpha *= Math.max(0, Math.min(1, opts.opacity));
  }
  ctx.drawImage(layer, opts.x ?? 0, opts.y ?? 0);
  ctx.restore();
}
