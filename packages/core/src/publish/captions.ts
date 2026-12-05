import type { YoutubePack } from "../producer/youtube";

export const CAPTION_CAPS: Record<string, number> = {
  x: 280,
  linkedin: 1500,
  "linkedin-page": 1500,
  threads: 500,
  instagram: 2200,
  tiktok: 2200,
  facebook: 2200,
  youtube: 5000,
};

export const DEFAULT_CAPTION_CAP = 1500;

export function captionCap(provider: string): number {
  return CAPTION_CAPS[provider] ?? DEFAULT_CAPTION_CAP;
}

export function truncateAtWordBoundary(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const slice = trimmed.slice(0, max);
  const lastSpace = slice.lastIndexOf(" ");
  return (lastSpace > 0 ? slice.slice(0, lastSpace) : slice).trimEnd();
}

export function deriveCaption(pack: YoutubePack, provider: string): string {
  const title = pack.titles[0] ?? "";
  const hashtags = pack.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
  const joined = hashtags.length > 0 ? `${title}\n\n${hashtags}` : title;
  return truncateAtWordBoundary(joined, captionCap(provider));
}

const AUTHORED_CAPTION_GETTERS: Record<string, (pack: YoutubePack) => string | undefined> = {
  youtube: (p) => p.description,
  linkedin: (p) => p.linkedinPost,
  "linkedin-page": (p) => p.linkedinPost,
  instagram: (p) => p.platformCaptions?.instagram,
  threads: (p) => p.platformCaptions?.instagram,
  tiktok: (p) => p.platformCaptions?.tiktok,
  x: (p) => p.platformCaptions?.x,
  facebook: (p) => p.platformCaptions?.facebook,
};

function authoredCaptionForProvider(pack: YoutubePack, provider: string): string | undefined {
  return AUTHORED_CAPTION_GETTERS[provider]?.(pack);
}

export function captionForProvider(pack: YoutubePack, provider: string): string {
  const authored = authoredCaptionForProvider(pack, provider);
  if (authored !== undefined && authored.trim().length > 0) {
    return truncateAtWordBoundary(authored, captionCap(provider));
  }
  return deriveCaption(pack, provider);
}
