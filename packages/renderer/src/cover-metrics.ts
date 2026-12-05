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
