import { z } from "zod/v4";
import { LibraryAddError, sniffImageFormat } from "@ossclip/core";
import { createGuardedFetch } from "./guarded-fetch";
import { fetchLibraryBytes } from "./library-fetch";

const ICONIFY_API_BASE = "https://api.iconify.design";

/** Curated brand and developer logo collections available in Iconify. */
export const ICONIFY_LOGO_PREFIXES = [
  "logos",
  "devicon",
  "skill-icons",
  "simple-icons",
  "vscode-icons",
  "cib",
  "fa6-brands",
] as const;

const ICONIFY_ID_RE = /^([a-z0-9-]+):([a-z0-9-]+)$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;
const DEFAULT_SEARCH_LIMIT = 36;
const MAX_SEARCH_LIMIT = 64;
const DEFAULT_SVG_HEIGHT = 256;
const DEFAULT_TIMEOUT_MS = 10_000;
const ICONIFY_SVG_MAX_BYTES = 512 * 1024;

export interface IconifyIconItem {
  id: string;
  prefix: string;
  name: string;
  displayName: string;
  collectionName: string;
  hasPalette: boolean;
}

export interface IconifySearchResult {
  icons: IconifyIconItem[];
  total: number;
}

const IconifySearchResponseSchema = z.object({
  icons: z.array(z.string()).default([]),
  total: z.number().int().nonnegative().default(0),
  collections: z
    .record(
      z.string(),
      z.object({
        name: z.string().optional(),
        palette: z.boolean().optional(),
      }),
    )
    .optional(),
});

export function parseIconifyId(raw: string): { prefix: string; name: string } | null {
  const m = ICONIFY_ID_RE.exec(raw.trim());
  if (!m) return null;
  return { prefix: m[1]!, name: m[2]! };
}

export function isValidHexColor(color: string): boolean {
  return HEX_COLOR_RE.test(color.trim());
}

function normalizeHexColor(color: string): string | null {
  if (!isValidHexColor(color)) return null;
  const raw = color.trim().replace(/^#/, "").toLowerCase();
  const expanded = raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw;
  return `#${expanded}`;
}

const NOISE_SUFFIXES = new Set(["icon", "logo", "dark", "light", "plain", "original", "wordmark", "color", "solid"]);

export function iconifyDisplayName(id: string): string {
  const parsed = parseIconifyId(id);
  const rawName = parsed ? parsed.name : id;
  const parts = rawName.split("-").filter(Boolean);
  while (parts.length > 1 && NOISE_SUFFIXES.has(parts[parts.length - 1]!.toLowerCase())) {
    parts.pop();
  }
  return parts
    .map((p) => (p.length <= 2 ? p.toUpperCase() : p[0]!.toUpperCase() + p.slice(1)))
    .join(" ");
}

export function iconifySvgUrl(
  id: string,
  opts: { color?: string; height?: number } = {},
): string {
  const parsed = parseIconifyId(id);
  if (!parsed) throw new LibraryAddError(`invalid Iconify icon id: "${id}"`);
  const params = new URLSearchParams();
  const height = opts.height ?? DEFAULT_SVG_HEIGHT;
  if (height > 0 && Number.isFinite(height)) params.set("height", String(Math.round(height)));
  if (opts.color !== undefined && opts.color.trim() !== "") {
    if (!isValidHexColor(opts.color)) {
      throw new LibraryAddError(`invalid hex color: "${opts.color}"`);
    }
    params.set("color", opts.color.trim());
  }
  const qs = params.toString();
  return `${ICONIFY_API_BASE}/${parsed.prefix}/${parsed.name}.svg${qs ? `?${qs}` : ""}`;
}

function buildSearchUrl(query: string, scope: "logos" | "all", limit: number): string {
  const params = new URLSearchParams();
  params.set("query", query);
  params.set("limit", String(limit));
  if (scope === "logos") params.set("prefixes", ICONIFY_LOGO_PREFIXES.join(","));
  return `${ICONIFY_API_BASE}/search?${params.toString()}`;
}

function toIconifyItem(
  rawId: string,
  collections: Record<string, { name?: string; palette?: boolean }>,
): IconifyIconItem | null {
  const parsed = parseIconifyId(rawId);
  if (!parsed) return null;
  const col = collections[parsed.prefix];
  return {
    id: `${parsed.prefix}:${parsed.name}`,
    prefix: parsed.prefix,
    name: parsed.name,
    displayName: iconifyDisplayName(rawId),
    collectionName: col?.name ?? parsed.prefix,
    hasPalette: col?.palette === true,
  };
}

export async function searchIconify(
  query: string,
  opts: {
    scope?: "logos" | "all";
    limit?: number;
    fetch?: typeof fetch;
    timeoutMs?: number;
  } = {},
): Promise<IconifySearchResult> {
  const trimmed = query.trim();
  if (trimmed === "") return { icons: [], total: 0 };
  const scope = opts.scope ?? "logos";
  const limit = Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.trunc(opts.limit ?? DEFAULT_SEARCH_LIMIT)));
  const url = buildSearchUrl(trimmed, scope, limit);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const doFetch = opts.fetch ?? createGuardedFetch({ timeoutMs });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await doFetch(url, { redirect: "manual", signal: controller.signal });
  } catch (e) {
    throw new LibraryAddError(
      `could not reach Iconify: ${e instanceof Error ? e.message : String(e)}`,
      { kind: "unreachable" },
    );
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new LibraryAddError(`Iconify answered ${res.status}`, { kind: "status", status: res.status });
  }
  const raw: unknown = await res.json().catch(() => null);
  const parsed = IconifySearchResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new LibraryAddError("Iconify returned an unexpected search response", { kind: "unreachable" });
  }
  const collections = parsed.data.collections ?? {};
  const icons = parsed.data.icons
    .map((id) => toIconifyItem(id, collections))
    .filter((item): item is IconifyIconItem => item !== null);
  return { icons, total: parsed.data.total };
}

function parseSvgViewBox(openTag: string): [number, number, number, number] {
  const vb = /viewBox=["']\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(openTag);
  if (vb) {
    const nums = vb.slice(1, 5).map(Number);
    if (nums.every((n) => Number.isFinite(n)) && nums[2]! > 0 && nums[3]! > 0) {
      return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
    }
  }
  const wMatch = /\bwidth=["']([\d.]+)/i.exec(openTag);
  const hMatch = /\bheight=["']([\d.]+)/i.exec(openTag);
  const w = wMatch ? Number(wMatch[1]) : 24;
  const h = hMatch ? Number(hMatch[1]) : 24;
  return [0, 0, Number.isFinite(w) && w > 0 ? w : 24, Number.isFinite(h) && h > 0 ? h : 24];
}

export function applySvgBackground(bytes: Uint8Array, bg: string): Uint8Array {
  const hex = normalizeHexColor(bg);
  if (!hex) throw new LibraryAddError("invalid background hex color", { kind: "invalid" });
  const svg = Buffer.from(bytes).toString("utf8");
  const tagMatch = /<svg\b[^>]*>/i.exec(svg);
  if (!tagMatch) return bytes;
  const openTag = tagMatch[0];
  const [minX, minY, w, h] = parseSvgViewBox(openTag);
  const pad = Math.max(w, h) * 0.16;
  const vx = Number((minX - pad).toFixed(2));
  const vy = Number((minY - pad).toFixed(2));
  const vw = Number((w + pad * 2).toFixed(2));
  const vh = Number((h + pad * 2).toFixed(2));
  const rx = Number((Math.min(vw, vh) * 0.16).toFixed(2));
  const nextViewBox = `viewBox="${vx} ${vy} ${vw} ${vh}"`;
  const updatedOpenTag = /viewBox=["'][^"']*["']/i.test(openTag)
    ? openTag.replace(/viewBox=["'][^"']*["']/i, nextViewBox)
    : openTag.replace(/>$/, ` ${nextViewBox}>`);
  const rect = `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" rx="${rx}" fill="${hex}"/>`;
  const idx = tagMatch.index;
  const out = `${svg.slice(0, idx)}${updatedOpenTag}${rect}${svg.slice(idx + openTag.length)}`;
  return new Uint8Array(Buffer.from(out, "utf8"));
}

export async function fetchIconifySvg(
  id: string,
  opts: {
    color?: string;
    bg?: string;
    height?: number;
    fetch?: typeof fetch;
    timeoutMs?: number;
  } = {},
): Promise<Uint8Array> {
  if (opts.bg !== undefined && opts.bg.trim() !== "" && !isValidHexColor(opts.bg)) {
    throw new LibraryAddError("invalid background hex color", { kind: "invalid" });
  }
  const url = iconifySvgUrl(id, { color: opts.color, height: opts.height });
  const bytes = await fetchLibraryBytes(url, {
    fetch: opts.fetch,
    maxBytes: ICONIFY_SVG_MAX_BYTES,
    timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxRedirects: 3,
  });
  if (sniffImageFormat(bytes) !== "svg") {
    throw new LibraryAddError(`Iconify did not return an SVG for "${id}"`, { kind: "unreachable" });
  }
  return opts.bg && opts.bg.trim() !== "" ? applySvgBackground(bytes, opts.bg) : bytes;
}
