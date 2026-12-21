import { closeSync, openSync, readFileSync, readSync, readdirSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod/v4";
import { CONFIG_DIR } from "./config";
import { autoMatchableName } from "./overlay-match";

/**
 * The global overlay library — `~/.clipyk/library/` — discovered and grown.
 * The `lut-library.ts` / `sfx-pack.ts` shape: the loader is a thin fs layer
 * that never throws and reports per-file issues, because `library.json` is
 * hand-editable user input and one typo must cost one logo, not the produce
 * run (spec "Library on disk"). Node-only: the browser-safe matcher and cue
 * resolver consume `LoadedLibraryEntry` values, never this module.
 */

export const LIBRARY_INDEX_FILE = "library.json";

/** Upload cap (plan Global Constraints): checked BEFORE sniffing or writing. */
export const LIBRARY_MAX_BYTES = 20 * 1024 * 1024;

export type OverlayKind = "logo" | "image" | "gif";
export type OverlayLook = "overlay" | "card";
/**
 * `jpg`, never `jpeg`: the staged file's extension downstream is derived from
 * this value alone, so it must already be the extension we want on disk.
 */
export type ImageFormat = "png" | "jpg" | "webp" | "svg" | "gif";

export interface LibraryEntry {
  id: string;
  /** Relative to the library dir — never absolute, never escaping it. */
  file: string;
  /** First = display name; the rest are aliases the matcher also hears. */
  names: string[];
  kind: OverlayKind;
  look?: OverlayLook;
  /** An sfx sound id; `null` is an explicit "silent", absent means "pop". */
  sound?: string | null;
}

/** An entry resolved to a file on disk. `absPath` stays server-side, like SFX. */
export interface LoadedLibraryEntry extends LibraryEntry {
  absPath: string;
  /** Sniffed from the bytes, not the extension (spec "Library on disk"). */
  format: ImageFormat;
}

/** Library entry ids (plan Global Constraints "Ids"). */
const ENTRY_ID_RE = /^[a-z0-9][a-z0-9-]*$/;

const OverlayKindSchema = z.enum(["logo", "image", "gif"]);

export const LibraryEntrySchema: z.ZodType<LibraryEntry> = z.object({
  id: z.string().regex(ENTRY_ID_RE),
  file: z.string().min(1),
  names: z.array(z.string().trim().min(1)).min(1),
  kind: OverlayKindSchema,
  look: z.enum(["overlay", "card"]).optional(),
  sound: z.string().min(1).nullable().optional(),
});

/** Where the library lives: `~/.clipyk/library/`. */
export function userLibraryDir(): string {
  return join(CONFIG_DIR, "library");
}

/**
 * The extensions that make a dropped file a CANDIDATE for the unindexed scan.
 * The extension only nominates; the bytes decide (`sniffImageFormat`). The
 * filter exists so a `.DS_Store` or a `notes.txt` beside the logos is silence,
 * not an issue line on every produce.
 */
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif"]);

/**
 * How much of a file the sniffer sees. SVG is the only format that needs more
 * than 12 bytes: an exporter's XML prolog, comment banner and DOCTYPE come
 * before the `<svg` root, and 4 KB covers every one seen in practice without
 * reading a 20 MB GIF whole on every library load.
 */
const SNIFF_BYTES = 4096;

const startsWith = (bytes: Uint8Array, sig: readonly number[], at = 0): boolean =>
  bytes.length >= at + sig.length && sig.every((b, i) => bytes[at + i] === b);

const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));

/**
 * The image format of `bytes` by magic number, or null. Magic bytes rather
 * than the extension because the extension is whatever the URL or the user's
 * file manager said — an HTML error page saved as `logo.png` must be refused
 * here, not discovered as a broken box in a render (spec "Formats").
 *
 * SVG has no magic number, so it is recognised by its ROOT element: after an
 * optional BOM, whitespace, XML prolog, comments and DOCTYPE, the first element
 * must be `<svg`. An `<html>` page that embeds an `<svg>` is not an SVG.
 */
export function sniffImageFormat(bytes: Uint8Array): ImageFormat | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpg";
  if (startsWith(bytes, ascii("GIF87a")) || startsWith(bytes, ascii("GIF89a"))) return "gif";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "webp";
  return isSvgRoot(bytes) ? "svg" : null;
}

function isSvgRoot(bytes: Uint8Array): boolean {
  let text = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, SNIFF_BYTES));
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  // Each alternative is one thing allowed before the root; repeated until none
  // match. DOCTYPE may carry an internal subset in brackets.
  const preamble =
    /^(?:\s+|<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\])?\s*>)/i;
  for (;;) {
    const m = preamble.exec(text);
    if (!m || m[0].length === 0) break;
    text = text.slice(m[0].length);
  }
  // `<svg` followed by whitespace, `>` or `/` — so `<svgfoo>` is not an SVG.
  return /^<svg[\s>/]/.test(text);
}

/**
 * The pixel size a raster image declares in its header, or null when the
 * header is missing, truncated or declares a zero side. The logo finder
 * keeps a raster candidate only when its short side is at least 64 px
 * (logo-finder spec §Step 2), because a 32 px favicon blown up to overlay
 * size is a blur, not a logo. Always null for SVG: it has no pixel size, and
 * the spec exempts it from the floor.
 *
 * Only headers are read, never pixels, so a file that lies about its size
 * passes; the bytes still have to sniff as an image first.
 */
function validSize(width: number, height: number): { width: number; height: number } | null {
  return width > 0 && height > 0 ? { width, height } : null;
}

type WebpParser = (
  bytes: Uint8Array,
  le16: (at: number) => number,
  le24: (at: number) => number,
) => { width: number; height: number } | null;

const WEBP_CHUNK_PARSERS: Record<string, WebpParser> = {
  "VP8 ": (b, le16) =>
    b.length >= 30 && startsWith(b, [0x9d, 0x01, 0x2a], 23)
      ? validSize(le16(26) & 0x3fff, le16(28) & 0x3fff)
      : null,
  VP8L: (b) => {
    if (b.length < 25 || b[20] !== 0x2f) return null;
    const bits = (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0;
    return validSize((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  },
  VP8X: (b, _le16, le24) => (b.length >= 30 ? validSize(le24(24) + 1, le24(27) + 1) : null),
};

function webpSize(
  bytes: Uint8Array,
  le16: (at: number) => number,
  le24: (at: number) => number,
): { width: number; height: number } | null {
  if (bytes.length < 16) return null;
  const chunk = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  return WEBP_CHUNK_PARSERS[chunk]?.(bytes, le16, le24) ?? null;
}

function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || !startsWith(bytes, ascii("IHDR"), 12)) return null;
  const w = ((bytes[16]! << 24) >>> 0) + (bytes[17]! << 16) + (bytes[18]! << 8) + bytes[19]!;
  const h = ((bytes[20]! << 24) >>> 0) + (bytes[21]! << 16) + (bytes[22]! << 8) + bytes[23]!;
  return validSize(w, h);
}

export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const be16 = (at: number): number => (bytes[at]! << 8) | bytes[at + 1]!;
  const le16 = (at: number): number => bytes[at]! | (bytes[at + 1]! << 8);
  const le24 = (at: number): number => bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16);
  switch (sniffImageFormat(bytes)) {
    case "png":
      return pngSize(bytes);
    case "gif":
      return bytes.length >= 10 ? validSize(le16(6), le16(8)) : null;
    case "jpg":
      return jpegSize(bytes, be16);
    case "webp":
      return webpSize(bytes, le16, le24);
    default:
      return null;
  }
}

const isStandaloneJpegMarker = (m: number): boolean => m === 0x01 || (m >= 0xd0 && m <= 0xd7);
const isSofJpegMarker = (m: number): boolean =>
  m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

function nextJpegMarker(bytes: Uint8Array, at: number): { marker: number; pos: number } | null {
  if (bytes[at] !== 0xff) return null;
  let pos = at + 1;
  while (pos < bytes.length && bytes[pos] === 0xff) pos++;
  return pos < bytes.length ? { marker: bytes[pos]!, pos: pos - 1 } : null;
}

function advanceJpegSegment(
  bytes: Uint8Array,
  pos: number,
  marker: number,
  be16: (at: number) => number,
): { done: true; size: { width: number; height: number } | null } | { done: false; next: number } {
  if (isStandaloneJpegMarker(marker)) return { done: false, next: pos + 2 };
  if (marker === 0xd9 || marker === 0xda) return { done: true, size: null };
  const length = be16(pos + 2);
  if (length < 2) return { done: true, size: null };
  if (isSofJpegMarker(marker)) {
    return {
      done: true,
      size: pos + 9 <= bytes.length ? validSize(be16(pos + 7), be16(pos + 5)) : null,
    };
  }
  return { done: false, next: pos + 2 + length };
}

function jpegSize(
  bytes: Uint8Array,
  be16: (at: number) => number,
): { width: number; height: number } | null {
  let at = 2;
  while (at + 3 < bytes.length) {
    const step = nextJpegMarker(bytes, at);
    if (!step) return null;
    const res = advanceJpegSegment(bytes, step.pos, step.marker, be16);
    if (res.done) return res.size;
    at = res.next;
  }
  return null;
}

/** Up to `SNIFF_BYTES` from the head of a file; throws like any fs read. */
function readHead(path: string): Uint8Array {
  const fd = openSync(path, "r");
  try {
    const buf = new Uint8Array(SNIFF_BYTES);
    const n = readSync(fd, buf, 0, SNIFF_BYTES, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

const NOT_AN_IMAGE = "not a supported image (png, jpg, webp, svg or gif)";

/** Longest slug before a collision suffix — keeps file names sane on every OS. */
const SLUG_MAX = 48;

/**
 * A library id for `name` that is not in `taken`. The id is also the file
 * stem on disk, so this is the ONLY thing that names a written file: a
 * `../../x` name has every separator folded to `-` and edge dashes trimmed,
 * leaving `x` — path traversal cannot survive it (spec "POST /api/library":
 * the file name comes from the slug, never from the URL or path).
 *
 * Collisions get `-2`, `-3`, … rather than a random tail so a user who adds
 * "GDE" twice can tell which is which in `library.json`.
 */
export function slugifyEntryId(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, SLUG_MAX)
      .replace(/^-+|-+$/g, "") ||
    // A name with nothing ASCII-sluggable (CJK, emoji, punctuation) still
    // needs an id that passes ENTRY_ID_RE.
    "overlay";
  let suffix = 1;
  let candidate = base;
  while (taken.has(candidate)) {
    suffix += 1;
    candidate = `${base}-${suffix}`;
  }
  return candidate;
}

/** `google-cloud` → "google cloud": the drop-in name rule (spec "Unindexed files"). */
const stemToName = (stem: string): string => stem.replace(/[-_]+/g, " ").trim();

/** True when `file` resolves inside `dir` — an index entry must not reach out. */
export function insideDir(dir: string, file: string): boolean {
  if (isAbsolute(file)) return false;
  const rel = relative(resolve(dir), resolve(dir, file));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

export interface OverlayLibraryIssue {
  /** The file (or `library.json`) the problem is about. */
  file: string;
  message: string;
}

export interface OverlayLibrary {
  entries: LoadedLibraryEntry[];
  issues: OverlayLibraryIssue[];
}

/**
 * Every usable entry under `dir`: the indexed ones from `library.json` first,
 * then every image file the index does not mention, under its stem name.
 *
 * A missing directory is the normal case (most users never build a library),
 * not an issue. `dir` is a default parameter rather than a `homedir()` read
 * inside, so tests point it at a tmp dir (`loadLutLibrary`'s rule).
 *
 * A file named by ANY index entry — even one the schema rejects — is withheld
 * from the unindexed scan. Falling back to its stem name would put a word on
 * screen its author never chose, and wrong-word pops are the main anti-goal.
 */
const IMAGE_FORMAT_SET = new Set<string>(["png", "jpg", "webp", "svg", "gif"]);

function readImageFormat(absPath: string): string {
  try {
    return sniffImageFormat(readHead(absPath)) ?? NOT_AN_IMAGE;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT"
      ? "missing file"
      : `unreadable: ${String(e)}`;
  }
}

function isImageFormat(v: string): v is ImageFormat {
  return IMAGE_FORMAT_SET.has(v);
}

function stringField(raw: unknown, key: "file" | "id"): string | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const val = (raw as Record<string, unknown>)[key];
  return typeof val === "string" ? val : undefined;
}

function parseIndexedEntry(
  raw: unknown,
  dir: string,
  claimed: Set<string>,
  issues: OverlayLibraryIssue[],
): LibraryEntry | null {
  const file = stringField(raw, "file");
  if (file !== undefined) claimed.add(resolve(dir, file));
  const named = stringField(raw, "id") ?? "<unnamed>";
  const parsed = LibraryEntrySchema.safeParse(raw);
  if (!parsed.success) {
    issues.push({ file: file ?? named, message: `skipped "${named}": ${parsed.error.message}` });
    return null;
  }
  return parsed.data;
}

function loadIndexedEntry(
  raw: unknown,
  dir: string,
  taken: Set<string>,
  claimed: Set<string>,
  entries: LoadedLibraryEntry[],
  issues: OverlayLibraryIssue[],
): void {
  const entry = parseIndexedEntry(raw, dir, claimed, issues);
  if (!entry) return;
  if (!insideDir(dir, entry.file)) {
    issues.push({
      file: entry.file,
      message: `skipped "${entry.id}": file must be inside the library folder`,
    });
    return;
  }
  if (taken.has(entry.id)) {
    issues.push({
      file: entry.file,
      message: `skipped "${entry.id}": duplicate id, the first entry wins`,
    });
    return;
  }
  const absPath = join(dir, entry.file);
  const format = readImageFormat(absPath);
  if (!isImageFormat(format)) {
    issues.push({ file: entry.file, message: `skipped "${entry.id}": ${format}` });
    return;
  }
  taken.add(entry.id);
  entries.push({ ...entry, absPath, format });
  for (const n of entry.names.filter((x) => !autoMatchableName(x))) {
    issues.push({
      file: entry.file,
      message: `"${entry.id}": name "${n}" is too short to auto-place in lowercase — give it its capitals or a longer name in ${LIBRARY_INDEX_FILE}`,
    });
  }
}

function loadUnindexedFile(
  name: string,
  dir: string,
  taken: Set<string>,
  claimed: ReadonlySet<string>,
  entries: LoadedLibraryEntry[],
  issues: OverlayLibraryIssue[],
): void {
  if (name.startsWith(".") || !IMAGE_EXTENSIONS.has(extname(name).toLowerCase())) return;
  const absPath = join(dir, name);
  if (claimed.has(resolve(absPath))) return;
  const format = readImageFormat(absPath);
  if (!isImageFormat(format)) {
    issues.push({ file: name, message: format });
    return;
  }
  const stem = basename(name, extname(name));
  const id = slugifyEntryId(stem, taken);
  taken.add(id);
  const entryName = stemToName(stem) || id;
  if (!autoMatchableName(entryName)) {
    issues.push({
      file: name,
      message: `"${entryName}" is too short to auto-place from a lowercase file name — name it in ${LIBRARY_INDEX_FILE} to auto-place (it can still be placed by hand)`,
    });
  }
  entries.push({
    id,
    file: name,
    names: [entryName],
    kind: format === "gif" ? "gif" : "logo",
    absPath,
    format,
  });
}

export function loadOverlayLibrary(dir: string = userLibraryDir()): OverlayLibrary {
  let names: string[];
  try {
    names = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name)
      .toSorted();
  } catch {
    return { entries: [], issues: [] };
  }
  const entries: LoadedLibraryEntry[] = [];
  const issues: OverlayLibraryIssue[] = [];
  const taken = new Set<string>();
  const claimed = new Set<string>();
  if (names.includes(LIBRARY_INDEX_FILE)) {
    for (const raw of readIndexEntries(dir, issues))
      loadIndexedEntry(raw, dir, taken, claimed, entries, issues);
  }
  for (const name of names) loadUnindexedFile(name, dir, taken, claimed, entries, issues);
  return { entries, issues };
}

/**
 * The raw `entries` array of `library.json`, shallow-parsed so ONE bad entry
 * does not take the index down with it (`readPack`'s fail-soft posture). An
 * unreadable or malformed index is one issue; the unindexed scan still runs.
 */
function readIndexEntries(dir: string, issues: OverlayLibraryIssue[]): unknown[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(dir, LIBRARY_INDEX_FILE), "utf8"));
  } catch (e) {
    issues.push({
      file: LIBRARY_INDEX_FILE,
      message: `unreadable ${LIBRARY_INDEX_FILE}: ${String(e)}`,
    });
    return [];
  }
  const shell = IndexShellSchema.safeParse(raw);
  if (!shell.success) {
    issues.push({
      file: LIBRARY_INDEX_FILE,
      message: `invalid ${LIBRARY_INDEX_FILE}: ${shell.error.message}`,
    });
    return [];
  }
  return shell.data.entries;
}

/**
 * Loose so an add round-trips any top-level key a future version (or
 * the user) wrote — the add rewrites the whole file.
 */
const IndexShellSchema = z.looseObject({ entries: z.array(z.unknown()) });

/** A user-facing add failure; `message` is written to be shown as-is. */
export class LibraryAddError extends Error {
  /**
   * Why a DOWNLOAD failed, for callers that must not show the raw message.
   * The logo finder maps it to a fixed set of chip notes (ruling R15), so
   * the remote's wording never reaches production.json. Matching on the
   * message instead would break the moment a tray-facing string is
   * reworded. Absent for library-side refusals (sniff, size, slug).
   */
  readonly kind?: "status" | "timeout" | "unreachable" | "over-cap" | "invalid";
  /** The HTTP status, when `kind` is "status". */
  readonly status?: number;

  constructor(
    message: string,
    detail?: {
      kind: "status" | "timeout" | "unreachable" | "over-cap" | "invalid";
      status?: number;
    },
  ) {
    super(message);
    this.name = "LibraryAddError";
    if (detail !== undefined) {
      this.kind = detail.kind;
      if (detail.status !== undefined) this.status = detail.status;
    }
  }
}

const AddMetaSchema = z.object({
  name: z.string().trim().min(1, "a name is required"),
  aliases: z.array(z.string()).optional(),
  kind: OverlayKindSchema.optional(),
});

/** Write via a same-dir temp file + rename, so a crash never leaves half a file. */
export async function writeAtomic(
  path: string,
  data: Uint8Array | string,
  dir: string,
): Promise<void> {
  const tmp = join(dir, `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(tmp, data, { flag: "wx" });
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

/**
 * Add `bytes` to the library under a fresh slug id and return the loaded entry.
 * Every refusal is a `LibraryAddError` whose message the edit server returns
 * as its 400 body.
 *
 * Order matters: size, then format, then the index read — all before anything
 * is written — so a refused add leaves the folder exactly as it was.
 *
 * The id avoids every index id, every loaded id AND every existing file stem,
 * so an add can never overwrite a drop-in the index does not mention.
 *
 * Not safe against two concurrent adds to the same dir (read-modify-write of
 * the index); the single edit server is the only writer.
 */
export async function readOrInitLibraryIndex(
  indexPath: string,
): Promise<z.infer<typeof IndexShellSchema>> {
  let text: string | undefined;
  try {
    text = await readFile(indexPath, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new LibraryAddError(`cannot read ${LIBRARY_INDEX_FILE}: ${String(e)}`);
    }
    return { entries: [] };
  }
  let parsed: ReturnType<typeof IndexShellSchema.safeParse>;
  try {
    parsed = IndexShellSchema.safeParse(JSON.parse(text));
  } catch {
    throw new LibraryAddError(`${LIBRARY_INDEX_FILE} is not valid JSON; fix it before adding`);
  }
  if (!parsed.success) {
    throw new LibraryAddError(`${LIBRARY_INDEX_FILE} has no "entries" list; fix it before adding`);
  }
  return parsed.data;
}

function collectTakenLibraryIds(dir: string, indexEntries: readonly unknown[]): Set<string> {
  const taken = new Set<string>();
  for (const e of indexEntries) {
    const id = (e as { id?: unknown } | null)?.id;
    if (typeof id === "string") taken.add(id);
  }
  for (const e of loadOverlayLibrary(dir).entries) taken.add(e.id);
  for (const f of readdirSync(dir)) taken.add(basename(f, extname(f)).toLowerCase());
  return taken;
}

export function dedupeEntryNames(name: string, aliases: readonly string[]): string[] {
  const seen = new Set([name.toLowerCase()]);
  const names = [name];
  for (const alias of aliases.map((a) => a.trim())) {
    if (alias && !seen.has(alias.toLowerCase())) {
      seen.add(alias.toLowerCase());
      names.push(alias);
    }
  }
  return names;
}

const mb = (n: number): string => (n / (1024 * 1024)).toFixed(1);

export async function addLibraryEntry(
  bytes: Uint8Array,
  meta: { name: string; aliases?: string[]; kind?: OverlayKind },
  dir: string = userLibraryDir(),
): Promise<LoadedLibraryEntry> {
  if (bytes.byteLength > LIBRARY_MAX_BYTES) {
    throw new LibraryAddError(
      `file is ${mb(bytes.byteLength)} MB; the limit is ${mb(LIBRARY_MAX_BYTES)} MB`,
    );
  }
  const format = sniffImageFormat(bytes);
  if (!format) throw new LibraryAddError(`file is ${NOT_AN_IMAGE}`);
  const parsedMeta = AddMetaSchema.safeParse(meta);
  if (!parsedMeta.success) {
    throw new LibraryAddError(parsedMeta.error.issues.map((i) => i.message).join("; "));
  }
  const { name, aliases = [], kind } = parsedMeta.data;

  await mkdir(dir, { recursive: true });
  const indexPath = join(dir, LIBRARY_INDEX_FILE);
  const index = await readOrInitLibraryIndex(indexPath);
  const id = slugifyEntryId(name, collectTakenLibraryIds(dir, index.entries));
  const entry: LibraryEntry = {
    id,
    file: `${id}.${format}`,
    names: dedupeEntryNames(name, aliases),
    kind: kind ?? (format === "gif" ? "gif" : "logo"),
  };
  const absPath = join(dir, entry.file);
  await writeAtomic(absPath, bytes, dir);
  await writeAtomic(
    indexPath,
    `${JSON.stringify({ ...index, entries: [...index.entries, entry] }, null, 2)}
`,
    dir,
  );
  return { ...entry, absPath, format };
}
