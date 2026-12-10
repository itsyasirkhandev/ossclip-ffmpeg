import { splitCoverPillHeadline } from "@ossclip/core/browser";
import { coverTextRect, type Rect } from "@ossclip/scenes";

export interface CoverBannerMetrics {
  words: string[];
  fontSize: number;
  rect: Rect;
}

/**
 * Shared cover banner sizing and placement used by both the Remotion
 * CoverComposition and the native FFmpeg ASS cover renderer.
 */
export function coverBannerMetrics(
  text: string,
  outFrame: { width: number; height: number },
  face?: { centerYFrac: number; sizeFrac: number },
): CoverBannerMetrics {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const base = words.length <= 4 ? 96 : words.length <= 6 ? 78 : 64;
  const fontSize = Math.round(base * (Math.min(outFrame.width, outFrame.height) / 1080));
  const rect = coverTextRect(face && face.sizeFrac > 0 ? face : null, outFrame);
  return { words, fontSize, rect };
}

export interface CoverPillMetrics {
  words: string[];
  top: string;
  pill: string;
  topFontSize: number;
  pillFontSize: number;
  rect: Rect;
}

export function coverPillMetrics(
  text: string,
  outFrame: { width: number; height: number },
  face?: { centerYFrac: number; sizeFrac: number },
): CoverPillMetrics {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const { top, pill } = splitCoverPillHeadline(text);
  const scale = Math.min(outFrame.width, outFrame.height) / 1080;
  const topBase = words.length <= 4 ? 90 : words.length <= 6 ? 74 : 62;
  const pillBase = words.length <= 4 ? 104 : words.length <= 6 ? 86 : 72;
  const topFontSize = Math.round(topBase * scale);
  const pillFontSize = Math.round(pillBase * scale);
  const rect = coverTextRect(face && face.sizeFrac > 0 ? face : null, outFrame);
  return { words, top, pill, topFontSize, pillFontSize, rect };
}
