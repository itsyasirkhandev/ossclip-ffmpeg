import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod/v4";
import { CONFIG_DIR } from "./config";

/**
 * One sound in a pack. `kind` is a `z.literal("sound")` rather than a plain
 * string BECAUSE the field is reserved for future video memes: when that ships
 * the literal becomes an enum, and until then an entry declaring any other
 * kind must be skipped with a warning instead of loaded as a sound (a video
 * clip handed to `<Audio>` is a broken render, not a degraded one).
 *
 * `tags` is free-form, but "meme" is the ONE tag with semantics: it gates the
 * sound out of the menu below `--sfx-level meme`. Anything else is metadata a
 * pack author writes for themselves.
 */
export const SfxSoundSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  kind: z.literal("sound"),
  /** Relative to the pack directory — never absolute, never escaping it. */
  file: z.string().min(1),
  /**
   * The line the LLM reads when picking this sound. Capped rather than
   * unbounded because the whole library goes into every placement prompt;
   * this is pack metadata (a human wrote it), so a bare `.max` that REJECTS
   * is right here — the §112 "degrade instead of die" rule is about model
   * output, and a pack author gets a named issue and a skipped entry.
   */
  whenToUse: z.string().min(1).max(200),
  tags: z.array(z.string()).default([]),
  /** Mix level for this sound, multiplied by any per-placement gain. */
  gain: z.number().min(0).max(2).default(1),
  durationSec: z.number().positive().optional(),
});
export type SfxSound = z.infer<typeof SfxSoundSchema>;

export const SfxPackSchema = z.object({
  name: z.string().min(1),
  sounds: z.array(SfxSoundSchema),
});
export type SfxPack = z.infer<typeof SfxPackSchema>;

/** The only tag the pipeline reads — see `SfxSoundSchema.tags`. */
export const SFX_MEME_TAG = "meme";

/** A sound resolved to a file on disk, with the pack it came from. */
export interface LoadedSfxSound extends SfxSound {
  absPath: string;
  packName: string;
}

/**
 * Why a pack, or one entry in it, is not in the library. Every path that
 * skips something emits one of these; nothing here throws, because a
 * hand-written pack in `~/.clipyk/sfx` is user input and a typo in it must
 * cost sound effects, not the produce run.
 */
export interface SfxPackIssue {
  /** Pack directory name, or the pack's declared name for the bundled pack. */
  pack: string;
  issue: string;
}

export interface SfxLibrary {
  sounds: LoadedSfxSound[];
  issues: SfxPackIssue[];
}

/**
 * The bundled starter pack's directory. `import.meta.url` rather than a path
 * relative to cwd, the `nastaliqFontFile()` shape (fonts.ts) — and the
 * packaging test (R22 §111) scans for exactly that shape to prove `assets`
 * rides in the npm tarball.
 */
export function bundledSfxDir(): string {
  return fileURLToPath(new URL("../assets/sfx", import.meta.url));
}

/** Where user packs live: `~/.clipyk/sfx/<pack>/pack.json`. */
export function userSfxDir(): string {
  return join(CONFIG_DIR, "sfx");
}

/**
 * Read one pack directory. Returns the sounds it can resolve plus an issue
 * per entry it cannot — a missing mp3, an id that is not a slug, a `kind`
 * this version does not render. Never throws: unreadable JSON is one issue
 * for the whole pack.
 */
function entryStr(entry: unknown, key: "kind" | "id"): string | undefined {
  if (!entry || typeof entry !== "object") return undefined;
  const v = (entry as Record<string, unknown>)[key];
  return typeof v === "string" ? v : undefined;
}

function parsePackSoundEntry(
  entry: unknown,
  dir: string,
  packName: string,
  issues: SfxPackIssue[],
): LoadedSfxSound | null {
  const named = entryStr(entry, "id") ?? "<unnamed>";
  const kind = entryStr(entry, "kind");
  if (kind !== undefined && kind !== "sound") {
    issues.push({
      pack: packName,
      issue: `skipped "${named}": kind "${kind}" is not supported yet`,
    });
    return null;
  }
  const parsed = SfxSoundSchema.safeParse(entry);
  if (!parsed.success) {
    issues.push({ pack: packName, issue: `skipped "${named}": ${parsed.error.message}` });
    return null;
  }
  const absPath = join(dir, parsed.data.file);
  if (!existsSync(absPath)) {
    issues.push({
      pack: packName,
      issue: `skipped "${parsed.data.id}": missing file ${parsed.data.file}`,
    });
    return null;
  }
  return { ...parsed.data, absPath, packName };
}

function readPack(dir: string, label: string): SfxLibrary {
  const issues: SfxPackIssue[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(dir, "pack.json"), "utf8"));
  } catch (e) {
    return { sounds: [], issues: [{ pack: label, issue: `unreadable pack.json: ${String(e)}` }] };
  }
  const shell = z.object({ name: z.string().min(1), sounds: z.array(z.unknown()) }).safeParse(raw);
  if (!shell.success) {
    return {
      sounds: [],
      issues: [{ pack: label, issue: `invalid pack.json: ${shell.error.message}` }],
    };
  }
  const sounds: LoadedSfxSound[] = [];
  for (const entry of shell.data.sounds) {
    const loaded = parsePackSoundEntry(entry, dir, shell.data.name, issues);
    if (loaded) sounds.push(loaded);
  }
  return { sounds, issues };
}

/**
 * The bundled starter pack's label in `SfxPackIssue.pack` — the pack's declared
 * name, which is also what `readPack` falls back to when its manifest is
 * unreadable and there is no declared name to quote.
 */
const BUNDLED_PACK_LABEL = "clipyk-starter";

/**
 * The `sfxBundledPack` config key, resolved. Default TRUE — the bundled pack is
 * the library everyone who never wrote a pack has, so an absent key must keep
 * the shipped behaviour.
 *
 * `typeof === "boolean"`, never truthiness (CLAUDE.md's parse-don't-coerce):
 * a hand-edited `"sfxBundledPack": "no"` is a string, and coercing it would
 * read as `true` — the opposite of what its author typed. It earns one warning
 * and the default instead, and the warning is RETURNED rather than printed so
 * this stays pure (`resolveSfxLevel`'s shape).
 *
 * It lives HERE, next to the loader, rather than beside its siblings in the
 * CLI's produce.ts, because BOTH consumers need it — produce's sfx step and
 * the edit server's sfx routes — and produce.ts already imports edit.ts, so
 * the reverse import that would share it is a cycle. Two copies of this rule
 * is the failure the editor cannot afford: it would offer sounds produce
 * refuses to use.
 */
export function resolveSfxBundledPack(configValue: unknown): {
  include: boolean;
  warning?: string;
} {
  if (typeof configValue === "boolean") return { include: configValue };
  if (configValue === undefined) return { include: true };
  return {
    include: true,
    warning:
      "⚠ config sfxBundledPack ignored — expected true or false, " +
      "keeping the bundled pack in the library",
  };
}

/**
 * The bundled pack plus every user pack under `userDir`, merged by id.
 *
 * `includeBundled: false` (config `sfxBundledPack`) drops the bundled pack
 * entirely, so ONLY `~/.clipyk/sfx` feeds the placement menu. It is not the
 * same as overriding ids one by one: a user with their own pack still met
 * `pop`, `click` and `riser-short` in every prompt, and the only way to get
 * them out of the model's menu is to not load them.
 *
 * Duplicate policy:
 *  - user pack over bundled, silently — overriding a stock sound with your own
 *    recording is the WANTED case, not an error.
 *  - user vs user: the alphabetically first pack directory wins, with an issue,
 *    so the outcome is stable across filesystems that enumerate differently
 *    (readdir order is not a promise) and the loser is named out loud.
 *
 * `userDir` is a parameter with a default rather than a read of `homedir()`
 * inside, so tests point it at a tmp dir and never touch a real home.
 */
function listUserPackDirs(userDir: string): string[] {
  try {
    return readdirSync(userDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .toSorted();
  } catch {
    return [];
  }
}

function mergeUserPackSounds(
  pack: SfxLibrary,
  byId: Map<string, LoadedSfxSound>,
  owner: Map<string, { pack: string; user: boolean }>,
  issues: SfxPackIssue[],
): void {
  issues.push(...pack.issues);
  for (const s of pack.sounds) {
    const held = owner.get(s.id);
    if (held?.user) {
      issues.push({
        pack: s.packName,
        issue: `duplicate id "${s.id}" — keeping the one from "${held.pack}" (first pack alphabetically)`,
      });
      continue;
    }
    byId.set(s.id, s);
    owner.set(s.id, { pack: s.packName, user: true });
  }
}

function mergeBundledSounds(
  disabled: ReadonlySet<string>,
  byId: Map<string, LoadedSfxSound>,
  owner: Map<string, { pack: string; user: boolean }>,
  issues: SfxPackIssue[],
): void {
  const bundled = readPack(bundledSfxDir(), BUNDLED_PACK_LABEL);
  issues.push(...bundled.issues);
  for (const s of bundled.sounds) {
    if (disabled.has(s.id)) continue;
    byId.set(s.id, s);
    owner.set(s.id, { pack: s.packName, user: false });
  }
}

export function loadSfxLibrary(
  opts: { userDir?: string; includeBundled?: boolean } = {},
): SfxLibrary {
  const userDir = opts.userDir ?? userSfxDir();
  const includeBundled = opts.includeBundled ?? true;
  const issues: SfxPackIssue[] = [];
  const byId = new Map<string, LoadedSfxSound>();
  const owner = new Map<string, { pack: string; user: boolean }>();

  if (includeBundled) {
    mergeBundledSounds(readDisabledBundledIds(userDir), byId, owner, issues);
  }

  for (const name of listUserPackDirs(userDir)) {
    const dir = join(userDir, name);
    if (existsSync(join(dir, "pack.json"))) {
      mergeUserPackSounds(readPack(dir, name), byId, owner, issues);
    }
  }

  const sounds = [...byId.values()].toSorted((a, b) => a.id.localeCompare(b.id));
  if (!includeBundled && sounds.length === 0) {
    issues.push({
      pack: BUNDLED_PACK_LABEL,
      issue:
        `bundled pack excluded ("sfxBundledPack": false) and no user packs found in ` +
        `${userDir} — add a pack there, or set "sfxBundledPack": true to get it back`,
    });
  }
  return { sounds, issues };
}

/**
 * A fingerprint of the library as the MODEL sees it — id, whenToUse, tags,
 * gain — and deliberately not the audio bytes or the file paths.
 *
 * This rides the placement cache key, so hashing the mp3s would re-bill an
 * LLM call every time a pack is re-encoded at a different bitrate, for a
 * prompt that is byte-identical. Conversely an edited `whenToUse` DOES change
 * what the model was asked, so it must invalidate.
 */
export function sfxLibraryHash(sounds: readonly SfxSound[]): string {
  const material = [...sounds]
    .map((s) => ({
      id: s.id,
      whenToUse: s.whenToUse,
      // Sorted: tag order is authoring noise, not a different library.
      tags: [...s.tags].toSorted(),
      gain: s.gain,
    }))
    .toSorted((a, b) => a.id.localeCompare(b.id));
  return createHash("sha256").update(JSON.stringify(material)).digest("hex");
}

const CUSTOM_PACK_NAME = "custom";
const DISABLED_FILE = ".disabled.json";
const ALLOWED_AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".aac"]);

function readDisabledBundledIds(userDir: string): Set<string> {
  const file = join(userDir, DISABLED_FILE);
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { disabledIds?: unknown };
    if (!Array.isArray(raw.disabledIds)) return new Set();
    return new Set(raw.disabledIds.filter((id): id is string => typeof id === "string"));
  } catch {
    return new Set();
  }
}

function writeDisabledBundledIds(userDir: string, ids: ReadonlySet<string>): void {
  mkdirSync(userDir, { recursive: true });
  writeFileSync(
    join(userDir, DISABLED_FILE),
    `${JSON.stringify({ disabledIds: [...ids].toSorted() }, null, 2)}\n`,
    "utf8",
  );
}

function readRawPack(dir: string, fallbackName: string): SfxPack {
  const manifestPath = join(dir, "pack.json");
  if (!existsSync(manifestPath)) return { name: fallbackName, sounds: [] };
  try {
    const parsed = SfxPackSchema.safeParse(JSON.parse(readFileSync(manifestPath, "utf8")));
    return parsed.success ? parsed.data : { name: fallbackName, sounds: [] };
  } catch {
    return { name: fallbackName, sounds: [] };
  }
}

function writeRawPack(dir: string, pack: SfxPack): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pack.json"), `${JSON.stringify(pack, null, 2)}\n`, "utf8");
}

export function addUserSfxSound(opts: {
  id: string;
  whenToUse: string;
  tags?: string[];
  gain?: number;
  durationSec?: number;
  audioBytes: Uint8Array;
  ext?: string;
  userDir?: string;
}): LoadedSfxSound {
  const userDir = opts.userDir ?? userSfxDir();
  const ext = (opts.ext ?? ".mp3").toLowerCase();
  const safeExt = ALLOWED_AUDIO_EXTS.has(ext) ? ext : ".mp3";
  const file = `${opts.id}${safeExt}`;
  const sound = SfxSoundSchema.parse({
    id: opts.id,
    kind: "sound",
    file,
    whenToUse: opts.whenToUse,
    tags: opts.tags ?? [],
    gain: opts.gain ?? 1,
    ...(opts.durationSec !== undefined ? { durationSec: opts.durationSec } : {}),
  });
  const packDir = join(userDir, CUSTOM_PACK_NAME);
  mkdirSync(packDir, { recursive: true });
  const absPath = join(packDir, file);
  writeFileSync(absPath, opts.audioBytes);
  const pack = readRawPack(packDir, CUSTOM_PACK_NAME);
  pack.sounds = [...pack.sounds.filter((s) => s.id !== sound.id), sound];
  writeRawPack(packDir, pack);
  const disabled = readDisabledBundledIds(userDir);
  if (disabled.delete(sound.id)) writeDisabledBundledIds(userDir, disabled);
  return { ...sound, absPath, packName: pack.name };
}

function mergeSoundPatch(
  prev: SfxSound,
  opts: { whenToUse?: string; tags?: string[]; gain?: number },
): SfxSound {
  return SfxSoundSchema.parse({
    ...prev,
    whenToUse: opts.whenToUse ?? prev.whenToUse,
    tags: opts.tags ?? prev.tags,
    gain: opts.gain ?? prev.gain,
  });
}

function copyBundledSoundToCustom(
  userDir: string,
  opts: { id: string; whenToUse?: string; tags?: string[]; gain?: number },
): LoadedSfxSound | null {
  const bundled = readPack(bundledSfxDir(), BUNDLED_PACK_LABEL).sounds.find(
    (s) => s.id === opts.id,
  );
  if (!bundled) return null;
  const customDir = join(userDir, CUSTOM_PACK_NAME);
  mkdirSync(customDir, { recursive: true });
  const file = `${bundled.id}${extname(bundled.absPath) || ".mp3"}`;
  const absPath = join(customDir, file);
  copyFileSync(bundled.absPath, absPath);
  const next = SfxSoundSchema.parse({
    id: bundled.id,
    kind: "sound",
    file,
    whenToUse: opts.whenToUse ?? bundled.whenToUse,
    tags: opts.tags ?? bundled.tags,
    gain: opts.gain ?? bundled.gain,
    ...(bundled.durationSec !== undefined ? { durationSec: bundled.durationSec } : {}),
  });
  const pack = readRawPack(customDir, CUSTOM_PACK_NAME);
  pack.sounds = [...pack.sounds.filter((s) => s.id !== next.id), next];
  writeRawPack(customDir, pack);
  return { ...next, absPath, packName: pack.name };
}

export function updateUserSfxSound(opts: {
  id: string;
  whenToUse?: string;
  tags?: string[];
  gain?: number;
  userDir?: string;
}): LoadedSfxSound | null {
  const userDir = opts.userDir ?? userSfxDir();
  for (const name of listUserPackDirs(userDir)) {
    const dir = join(userDir, name);
    const pack = readRawPack(dir, name);
    const idx = pack.sounds.findIndex((s) => s.id === opts.id);
    if (idx === -1) continue;
    const next = mergeSoundPatch(pack.sounds[idx]!, opts);
    pack.sounds[idx] = next;
    writeRawPack(dir, pack);
    return { ...next, absPath: join(dir, next.file), packName: pack.name };
  }
  return copyBundledSoundToCustom(userDir, opts);
}

export function deleteUserSfxSound(opts: { id: string; userDir?: string }): boolean {
  const userDir = opts.userDir ?? userSfxDir();
  let removed = false;
  for (const name of listUserPackDirs(userDir)) {
    const dir = join(userDir, name);
    const pack = readRawPack(dir, name);
    const match = pack.sounds.find((s) => s.id === opts.id);
    if (!match) continue;
    pack.sounds = pack.sounds.filter((s) => s.id !== opts.id);
    writeRawPack(dir, pack);
    if (name === CUSTOM_PACK_NAME) {
      const f = join(dir, match.file);
      if (existsSync(f)) unlinkSync(f);
    }
    removed = true;
  }
  const isBundled = readPack(bundledSfxDir(), BUNDLED_PACK_LABEL).sounds.some(
    (s) => s.id === opts.id,
  );
  if (isBundled) {
    const disabled = readDisabledBundledIds(userDir);
    if (!disabled.has(opts.id)) {
      disabled.add(opts.id);
      writeDisabledBundledIds(userDir, disabled);
    }
    removed = true;
  }
  return removed;
}
