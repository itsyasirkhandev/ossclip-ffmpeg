import { LibraryAddError } from "@clipyk/core";

const HEX_COLOR_RE = /^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const BG_RECT_RE = /<rect\b[^>]*data-clipyk-bg="1"[^>]*\/?>/i;
const ORIG_VB_ATTR_RE = /\sdata-clipyk-orig-vb="([^"]*)"/i;
const VIEWBOX_ATTR_RE = /viewBox=["']([^"']*)["']/i;

function normalizeHexColor(color: string): string | null {
  if (!HEX_COLOR_RE.test(color.trim())) return null;
  const raw = color.trim().replace(/^#/, "").toLowerCase();
  const expanded =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  return `#${expanded}`;
}

function parsePositiveAttr(openTag: string, pattern: RegExp, fallback: number): number {
  const match = pattern.exec(openTag);
  const value = match ? Number(match[1]) : fallback;
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function parseExplicitViewBox(openTag: string): [number, number, number, number] | null {
  const vb = /viewBox=["']\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(
    openTag,
  );
  if (!vb) return null;
  const nums = vb.slice(1, 5).map(Number);
  if (nums.every((n) => Number.isFinite(n)) && nums[2]! > 0 && nums[3]! > 0) {
    return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
  }
  return null;
}

function parseSvgViewBox(openTag: string): [number, number, number, number] {
  return (
    parseExplicitViewBox(openTag) ?? [
      0,
      0,
      parsePositiveAttr(openTag, /\bwidth=["']([\d.]+)/i, 24),
      parsePositiveAttr(openTag, /\bheight=["']([\d.]+)/i, 24),
    ]
  );
}

function removeSvgBackground(svg: string): string {
  if (!BG_RECT_RE.test(svg)) return svg;
  let out = svg.replace(BG_RECT_RE, "");
  const tagMatch = /<svg\b[^>]*>/i.exec(out);
  if (!tagMatch) return out;
  const openTag = tagMatch[0];
  const origMatch = ORIG_VB_ATTR_RE.exec(openTag);
  let nextTag = openTag.replace(ORIG_VB_ATTR_RE, "");
  if (origMatch) {
    const origVb = origMatch[1]!;
    nextTag =
      origVb === ""
        ? nextTag.replace(/\s*viewBox=["'][^"']*["']/i, "")
        : nextTag.replace(VIEWBOX_ATTR_RE, `viewBox="${origVb}"`);
  }
  return `${out.slice(0, tagMatch.index)}${nextTag}${out.slice(tagMatch.index + openTag.length)}`;
}

function setSvgBackground(svg: string, hex: string): string {
  if (BG_RECT_RE.test(svg)) {
    return svg.replace(BG_RECT_RE, (rect) => rect.replace(/fill="[^"]*"/i, `fill="${hex}"`));
  }
  const tagMatch = /<svg\b[^>]*>/i.exec(svg);
  if (!tagMatch) return svg;
  const openTag = tagMatch[0];
  const origVb = VIEWBOX_ATTR_RE.exec(openTag)?.[1] ?? "";
  const [minX, minY, w, h] = parseSvgViewBox(openTag);
  const pad = Math.max(w, h) * 0.16;
  const vx = Number((minX - pad).toFixed(2));
  const vy = Number((minY - pad).toFixed(2));
  const vw = Number((w + pad * 2).toFixed(2));
  const vh = Number((h + pad * 2).toFixed(2));
  const rx = Number((Math.min(vw, vh) * 0.16).toFixed(2));
  const nextViewBox = `viewBox="${vx} ${vy} ${vw} ${vh}"`;
  let updatedOpenTag = VIEWBOX_ATTR_RE.test(openTag)
    ? openTag.replace(VIEWBOX_ATTR_RE, nextViewBox)
    : openTag.replace(/>$/, ` ${nextViewBox}>`);
  updatedOpenTag = updatedOpenTag.replace(/>$/, ` data-clipyk-orig-vb="${origVb}">`);
  const rect = `<rect data-clipyk-bg="1" x="${vx}" y="${vy}" width="${vw}" height="${vh}" rx="${rx}" fill="${hex}"/>`;
  const idx = tagMatch.index;
  return `${svg.slice(0, idx)}${updatedOpenTag}${rect}${svg.slice(idx + openTag.length)}`;
}

export function updateSvgBackground(bytes: Uint8Array, bg: string | null): Uint8Array {
  const svg = Buffer.from(bytes).toString("utf8");
  if (bg === null) {
    return new Uint8Array(Buffer.from(removeSvgBackground(svg), "utf8"));
  }
  const hex = normalizeHexColor(bg);
  if (!hex) throw new LibraryAddError("invalid background hex color", { kind: "invalid" });
  return new Uint8Array(Buffer.from(setSvgBackground(svg, hex), "utf8"));
}

function collectDistinctShapeFills(work: string): Set<string> {
  const fills = new Set<string>();
  for (const m of work.matchAll(/\bfill=["']([^"']+)["']/gi)) {
    const val = m[1]!.trim().toLowerCase();
    if (val !== "none" && !val.startsWith("url(")) fills.add(val);
  }
  return fills;
}

function recolorSvgFills(work: string, hex: string): string {
  const replaced = work.replace(/\b(fill|stroke)=["']currentColor["']/gi, `$1="${hex}"`);
  if (collectDistinctShapeFills(replaced).size > 1) return replaced;
  return replaced.replace(/\bfill=["'](?!none["']|url\()[^"']+["']/gi, `fill="${hex}"`);
}

function setSvgRootColor(work: string, hex: string): string {
  const tagMatch = /<svg\b[^>]*>/i.exec(work);
  if (!tagMatch) return work;
  const open = tagMatch[0];
  const nextOpen = /\bcolor=["'][^"']*["']/i.test(open)
    ? open.replace(/\bcolor=["'][^"']*["']/i, `color="${hex}"`)
    : open.replace(/>$/, ` color="${hex}">`);
  return `${work.slice(0, tagMatch.index)}${nextOpen}${work.slice(tagMatch.index + open.length)}`;
}

function tintSvgMarkup(svg: string, hex: string): string {
  const bgMatch = BG_RECT_RE.exec(svg);
  const bgPlaceholder = "__CLIPYK_BG_RECT_PLACEHOLDER__";
  const masked = bgMatch ? svg.replace(BG_RECT_RE, bgPlaceholder) : svg;
  const tinted = setSvgRootColor(recolorSvgFills(masked, hex), hex);
  return bgMatch ? tinted.replace(bgPlaceholder, bgMatch[0]) : tinted;
}

function applySvgTint(bytes: Uint8Array, color: string): Uint8Array {
  const hex = normalizeHexColor(color);
  if (!hex) throw new LibraryAddError("invalid hex color", { kind: "invalid" });
  const svg = Buffer.from(bytes).toString("utf8");
  return new Uint8Array(Buffer.from(tintSvgMarkup(svg, hex), "utf8"));
}

export function restyleSvgBytes(
  bytes: Uint8Array,
  opts: { bg?: string | null; color?: string },
): Uint8Array {
  let next = bytes;
  if (opts.color !== undefined) next = applySvgTint(next, opts.color);
  if (opts.bg !== undefined) next = updateSvgBackground(next, opts.bg);
  return next;
}
