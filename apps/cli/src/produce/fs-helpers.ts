import { createHash } from "node:crypto";
import {
  copyFileSync,
  createReadStream,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import {
  isParkedOverrideKey,
  isPlainTakeKey,
  LayoutSchema,
  clipykOutputPathFor,
  parkedOverrideBaseKey,
  run,
  type Layout,
} from "@clipyk/core";
import { DEFAULT_FACE, layoutSlots } from "@clipyk/scenes/geometry";
import { SIDE_IMAGE_SUBDIR } from "../paths";
import { workdirBaseName } from "../stranded-overrides";

export function copyIfChanged(source: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true });
  if (!existsSync(dest) || !filesIdentical(source, dest)) {
    copyFileSync(source, dest);
  }
}

export function sha1File(path: string): Promise<string> {
  return new Promise((res, rej) => {
    const h = createHash("sha1");
    createReadStream(path)
      .on("data", (c) => h.update(c))
      .on("end", () => res(h.digest("hex")))
      .on("error", rej);
  });
}

/**
 * Byte-for-byte comparison, used only to decide `planScreenshotSrcCopy`'s
 * `identical` input for a same-basename `side-images/` collision. Side
 * images are screenshots, not multi-gigabyte video — a size check plus a
 * full read is simpler and strictly more correct than hashing (no collision
 * risk to reason about) at a cost this call site never notices. IO glue,
 * kept out of the pure decision function on purpose.
 */
export function filesIdentical(a: string, b: string): boolean {
  if (statSync(a).size !== statSync(b).size) return false;
  return readFileSync(a).equals(readFileSync(b));
}

/**
 * Where a run's cache/work directory lives, keyed off `identity` — the input
 * file for an ordinary run, or the FOLDER itself for `produce <folder>`
 * (folder-input-brief.md: hashing is the caller's job because the two cases
 * hash different things — a file's bytes vs. a folder's path — this only
 * places the result). `--workdir` overrides the root; the identity's own
 * basename still names the subfolder so two different inputs sharing one
 * `--workdir` don't collide.
 */
export function deriveWorkdir(
  identity: string,
  hash: string,
  workdirOpt: string | undefined,
  landscape: boolean,
  aspect?: string,
): string {
  const workRoot = workdirOpt ? resolve(workdirOpt) : join(dirname(identity), ".clipyk");
  // The basename half is shared with the §131 stranded-edits scan so the
  // scan's matching can never drift from the naming it scans for.
  const suffix = aspect === "original" ? "-original" : landscape ? "-16x9" : "";
  const slug = `${workdirBaseName(identity)}-${hash}${suffix}`;
  if (workdirOpt && basename(workRoot) === slug) {
    return workRoot;
  }
  return join(workRoot, slug);
}

/**
 * Default output path when `--out` is not given. MUST be derived from the
 * ORIGINAL input the user typed, never from `input` after a folder run
 * reassigns it — review fix on the first cut of folder-input-brief.md: `input`
 * by render time is `<workdir>/source-concat.mp4`, so deriving the default
 * from it put `clipyk produce ~/Downloads/MyClips`'s output INSIDE the
 * hidden `.clipyk` workdir (`.../MyClips-<hash>/source-concat.clipyk.mp4`)
 * instead of beside the folder (`~/Downloads/MyClips.clipyk.mp4`), where a
 * file input's equivalent default already lands.
 */
export function defaultOutPath(originalInput: string): string {
  // Delegates to core so the refusal message's suggestion and the actual
  // default can never drift apart (and both strip the tab-completed trailing
  // slash — the 2026-08-18 hidden-dotfile-inside-the-folder field case).
  return clipykOutputPathFor(originalInput);
}

/**
 * The ⚠ line a REPLAYED produce prints when it keys to a different workdir
 * than the one the editor launched it for (2026-08-18 field cascade, part
 * 3): the edit server sets CLIPYK_REPLAY_WORKDIR to the workdir whose
 * command.json it is replaying; if the run then derives another workdir —
 * the folder's content changed since the record — the edits saved in the
 * old workdir's overrides.json silently stop applying, and nothing else in
 * the run says so. Pure (drift decision in, line out) so the comparison is
 * testable without spawning a replay; null when this isn't a replay or
 * nothing drifted.
 */
export function replayWorkdirWarning(
  replayedWorkdir: string | undefined,
  derivedWorkdir: string,
): string | null {
  if (replayedWorkdir === undefined || replayedWorkdir === "") return null;
  if (resolve(replayedWorkdir) === resolve(derivedWorkdir)) return null;
  return (
    `⚠ this run's workdir differs from the one the editor replayed — edits ` +
    `saved in ${join(replayedWorkdir, "overrides.json")} will NOT apply to ` +
    `this render (the input's content changed since that command was recorded)`
  );
}

/**
 * Which directory the render bundles its `publicDir` from — ALWAYS the
 * workdir, for every shape of run.
 *
 * Finding 3 (final-review fix wave): `dirname(renderVideo)` is where
 * Remotion's `staticFile()` and ffmpeg's `join(publicDir, videoFileName)`
 * look, so this function's answer has to be the one BOTH the accepted-image
 * check below and the real `renderProduction` call act on — a side-image
 * accepted from some OTHER directory passes the accept check and then 404s
 * inside the render, after the run has already spent the minutes getting
 * there. The parameters therefore stay even though only `work` is read: they
 * are the shape the tests pin, and reintroducing a `dirname(input)` branch
 * (the pre-2026-09-28 answer for a `--no-mezzanine` file run) fails every
 * one of them.
 *
 * What the old `dirname(input)` branch cost, and why it is gone: every
 * renderer-written artifact — `subtitles.ass`, `concat_list.txt`,
 * `filter_complex.txt`, `frame/`, plus the `wallpapers/`, `side-images/`,
 * `fonts/` and SFX staging that has to sit where the render reads — landed
 * BESIDE the user's video instead of inside the hidden `.clipyk` workdir
 * the rest of the run already used. The source video could not simply move
 * too: `videoFileName` must stay a bare basename (Remotion's `staticFile()`
 * and the editor's `/media/<name>` fetch both need one), so the source is
 * LINKED into the workdir instead — see `linkRenderSource`.
 */
export function planRenderPublicDir(p: {
  input: string;
  inputIsAnalysisInput: boolean;
  mezzanineWillBuild: boolean;
  work: string;
}): string {
  return p.work;
}

/**
 * Workdir-ROOT names produce() or the renderer write AFTER the render source
 * has been linked in — produce's `rawPath`, `normPath` and cover still, its
 * two late JSON records, and the three scripts `renderProductionFfmpeg`
 * writes into `publicDir`.
 *
 * The link is a HARD link, so a later write to one of these names would
 * write through it and truncate the user's original video. That single data
 * loss is what this set guards against — not tidiness. Names written BEFORE
 * the link need no listing: they are already on disk and are caught by the
 * `present` pass inside `linkRenderSource`. Add to this set whenever a new
 * fixed-name artifact starts landing in the workdir root after this point.
 */
const WORK_ROOT_PIPELINE_NAMES: ReadonlySet<string> = new Set([
  "render-raw.mp4", // produce: rawPath, the render's own output
  "render-norm.mp4", // produce: normPath, the loudnorm pass
  "cover-frame.png", // cover: COVER_FRAME_BASENAME, the extracted still
  "render-props.json", // produce: written from the props assembly
  "command.json", // produce: the replayable invocation record
  "subtitles.ass", // ffmpeg-renderer: join(publicDir, …)
  "concat_list.txt", // ffmpeg-renderer: join(publicDir, …)
  "filter_complex.txt", // ffmpeg-renderer: join(publicDir, …)
]);

/**
 * The name the source video takes inside the render's public dir (the
 * workdir), when the workdir doesn't already hold a usable link to it.
 *
 * Prefers the source's own basename, so `render-props.json`'s
 * `videoFileName`, the editor's `/media/<name>` fetch and `staticFile()`
 * stay byte-identical to a run that renders from the source's own folder.
 * `taken` holds what it may NOT use: `WORK_ROOT_PIPELINE_NAMES` plus every
 * entry already in the workdir root that is not this same file (a leftover
 * mezzanine, a previous run's link under another name, the extracted
 * `audio.wav`). Pure, so the fallback chain is testable without a
 * filesystem.
 */
function planRenderSourceName(base: string, taken: ReadonlySet<string>): string {
  const ext = extname(base);
  const stem = basename(base, ext);
  if (!taken.has(base)) return base;
  const first = `${stem}.source${ext}`;
  if (!taken.has(first)) return first;
  for (let i = 2; ; i++) {
    const candidate = `${stem}.source${i}${ext}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Whether two paths are the SAME file — one inode — not merely equal bytes.
 * The inode check matters for the link decision: two different videos that
 * happen to share a size and mtime must never be treated as interchangeable,
 * while a link this run (or the last one) created must be recognised and
 * reused rather than accumulating `.source2`, `.source3`, …
 *
 * `ino` is 0 on filesystems that do not report one, hence the size+mtime
 * fallback — coarser, but only reached where the platform gives us nothing
 * better to compare.
 */
function isSameFile(a: string, b: string): boolean {
  try {
    const sa = statSync(a);
    const sb = statSync(b);
    if (sa.ino !== 0 && sb.ino !== 0) return sa.ino === sb.ino && sa.dev === sb.dev;
    return sa.size === sb.size && sa.mtimeMs === sb.mtimeMs;
  } catch {
    return false;
  }
}

/**
 * Make `src` reachable inside `work` under a name `planRenderSourceName`
 * chose, and return that path.
 *
 * The render's public dir IS the workdir (see `planRenderPublicDir`), so the
 * renderer's `join(publicDir, videoFileName)`, Remotion's `staticFile()` and
 * the editor's `/media/` mount all have to find the source there — and
 * `videoFileName` cannot be made absolute instead, because those same two
 * consumers need a bare basename.
 *
 * A HARD link, not a copy: sources run to gigabytes and the workdir sits on
 * the source's own volume by construction (`<input dir>/.clipyk/…`), so the
 * link costs no space and no encode. `linkSync` throws EXDEV for a
 * cross-volume `--workdir` and EPERM on filesystems without links; copying
 * is correct in both, just not free, so it is the fallback rather than the
 * plan. A write that can only ever land on one of `WORK_ROOT_PIPELINE_NAMES`
 * is the reason the name is chosen at all — see that set.
 */
export function linkRenderSource(src: string, work: string): string {
  const taken = new Set<string>(WORK_ROOT_PIPELINE_NAMES);
  for (const entry of readdirSync(work)) {
    if (!isSameFile(join(work, entry), src)) taken.add(entry);
  }
  const dest = join(work, planRenderSourceName(basename(src), taken));
  // Reached only when `isSameFile` matched above — the link already exists.
  if (existsSync(dest)) return dest;
  try {
    linkSync(src, dest);
  } catch {
    copyFileSync(src, dest);
  }
  return dest;
}

/**
 * An http(s) URL `src` is ScreenshotFrame's own documented territory — the
 * component resolves `/^https?:\/\//` itself instead of calling
 * `staticFile()` (ScreenshotFrame.tsx) — so produce must pass it through
 * untouched: no filesystem lookup, no copy, no rewrite (audit fix: the
 * safe-src check used to reject a URL as "names a path, not a bare filename",
 * a misleading message about a shape the renderer explicitly supports).
 */
export function isRemoteScreenshotSrc(src: string): boolean {
  return /^https?:\/\//.test(src);
}

/** A bare filename: no separator of either flavor, and not a `.`/`..` segment. */
function isBareSafeName(name: string): boolean {
  return name.length > 0 && !/[\\/]/.test(name) && name !== "." && name !== "..";
}

/**
 * Whether an LLM-authored `ScreenshotFrame` `src` is safe to let drive
 * filesystem access AT ALL. Checked BEFORE the accept-list lookup, not just
 * before the copy — a crafted `src` could otherwise use `existsSync` itself
 * as a path-existence oracle. `src` is unconstrained free text the producer
 * invents from the transcript (R22 §112's comment on `ScreenshotFrameProps.
 * src` — "will happily invent... from the transcript"); a value containing a
 * path separator or a bare `.`/`..` segment is refused outright, never
 * sanitized down to a bare name and used anyway (CLAUDE.md: values from
 * outside are parsed, not coerced — a stripped `../../etc/passwd` silently
 * becoming `passwd` is exactly the kind of "looks handled" bug that rule
 * exists to prevent).
 *
 * ONE exception, and it is exactly one shape: `<SIDE_IMAGE_SUBDIR>/<bare
 * safe name>` — the self-namespaced form `produce()` itself writes back into
 * `production.json` post-copy (`planScreenshotSrcCopy`'s `destRel`).
 * `--scenes <path>` re-ingests a PRIOR run's scenes array as the documented
 * no-LLM tweak workflow (program.ts: "hand-authored scenes JSON — no LLM in
 * the loop"), and that array can legitimately already contain this exact
 * shape from the run it came from. Refusing it here would drop the image to
 * a placeholder on every `--scenes` re-run of a previously-produced project
 * — a regression this fix must not introduce while closing the traversal
 * hole. This is NOT a general "one slash is fine" rule: `side-images/../x`,
 * `side-images/a/b.png`, and `other/foo.png` all still fail below, since
 * only a first segment matching the fixed subfolder AND a bare name after
 * it qualifies.
 *
 * Deliberately NOT enforced as a zod `.refine` on `ScreenshotFrameProps.src`
 * itself: the schema has no notion of "this run's own accepted output," so
 * it can't distinguish the one safe slash-shape from every unsafe one
 * without duplicating this exact logic — and getting it wrong there would
 * reject produce's own accepted output on every future parse (the editor
 * re-parses `production.json` through this same schema). The boundary that
 * needs to refuse the LLM's raw guess (and allow its own prior output back
 * in) is produce()'s, not the schema's.
 */
export function isSafeScreenshotSrc(src: string): boolean {
  if (isBareSafeName(src)) return true;
  const parts = src.split("/");
  return parts.length === 2 && parts[0] === SIDE_IMAGE_SUBDIR && isBareSafeName(parts[1]!);
}

/**
 * What to do with an accepted side-image that has to leave `foundDir` and
 * land in the render's public dir. Landing inside a FIXED `side-images/`
 * subfolder (`SIDE_IMAGE_SUBDIR`, never the public dir's root) makes a
 * collision with a reserved pipeline filename (`mezzanine.mp4`,
 * `source-concat.mp4`, …) impossible BY CONSTRUCTION — those artifacts never
 * live in that subfolder — rather than something this function has to
 * detect. Important finding (final-review fix wave, second pass on Finding 3):
 * the original copy wrote straight to `join(publicDir, src)`, so a `src`
 * equal to `mezzanine.mp4` silently overwrote the real mezzanine BEFORE its
 * own `existsSync` guard ran, skipping the build and feeding a still image
 * to the renderer as `renderVideo`; on a folder run with mezzanine off, the
 * equivalent collision (`source-concat.mp4`) corrupted the actual analyzed
 * source for the run and every cache reuse after it. What namespacing
 * doesn't resolve on its own: whether the (now collision-free) destination
 * is free, already holds the identical bytes (a re-run, or two scenes
 * sharing one image — skip the redundant copy, still point `src` at it), or
 * holds something else under that name (two different images that happen to
 * share a basename — refuse rather than let the second clobber the first).
 */
export function planScreenshotSrcCopy(dest: {
  exists: boolean;
  identical: boolean;
}): "copy" | "skip-identical" | "conflict" {
  if (!dest.exists) return "copy";
  return dest.identical ? "skip-identical" : "conflict";
}

/**
 * The served relative URL a copied side-image is rewritten to. MUST be
 * POSIX-literal — never `path.join()` — because this string is a SERVED
 * URL, not a filesystem path: it gets written into `holder.props.src` and
 * read back by Remotion's `staticFile()`, which splits ONLY on `/`
 * (`static-file.js`: `path.split('/')`). `path.join()` uses the platform
 * separator, so on Windows this would silently become
 * `side-images\foo.png`, which `staticFile()` then encodes as ONE opaque
 * segment (`side-images%5Cfoo.png`) that matches nothing on disk — every
 * side-image render breaking on Windows, the exact shape of the 0.1.4→0.1.5
 * cautionary tale (CLAUDE.md's Releases section). Pulled out as its own
 * function so this literal can be pinned by a test independent of the
 * platform running that test.
 */
export function sideImageDestRel(src: string): string {
  return `${SIDE_IMAGE_SUBDIR}/${basename(src)}`;
}

/**
 * Frame-area share above which a layout's video slot is the SUBJECT rather
 * than an inset. `video-top` is 42% and full-bleed 100%; the pip bubble is 5%.
 */
export const PRIMARY_VIDEO_SLOT_AREA = 0.2;

/**
 * Every layout's video-slot shape for the producer's framing brief: aspect
 * in OUTPUT pixels, plus whether the slot is the SUBJECT (see
 * PRIMARY_VIDEO_SLOT_AREA above) rather than an inset. `frame` must reach
 * layoutSlots itself, not just the pixel multiply: layoutSlots defaults to
 * PORTRAIT_FRAME, and the R15 split layouts change GEOMETRY with orientation
 * — split-left is a {w:1, h:0.5} stack in portrait but a {w:0.5, h:1} side
 * panel in landscape — so omitting it fed portrait slot fractions times
 * landscape pixel dims to the brief, marking the wrong layouts UNAVAILABLE
 * on every 16:9 run (latent since R15 landscape support; surfaced by the
 * 2026-08-16 incident audit). Pure so both orientations are testable
 * without an LLM run.
 */
export function layoutSlotAspects(frame: {
  width: number;
  height: number;
}): { layout: Layout; slotAspect: number; primary: boolean }[] {
  return LayoutSchema.options.map((layout) => {
    const v = layoutSlots(layout, DEFAULT_FACE, [], frame).video;
    return {
      layout,
      slotAspect: (v.rect.w * frame.width) / (v.rect.h * frame.height),
      primary: v.opacity > 0 && v.rect.w * v.rect.h >= PRIMARY_VIDEO_SLOT_AREA,
    };
  });
}

/**
 * One orphaned scene edit, one honest sentence. A parked key (`…#orphaned`,
 * handoff-edit-anchoring) matches no cue BY DESIGN, so it surfaces in
 * `applyOverrides`' orphan list on every run — and "dropped" would tell the
 * user an edit is gone while the doc still holds it, anchor intact, waiting
 * for a plan that has its words again. Pure so both sentences are testable
 * without a produce run.
 */
export function orphanEditLine(id: string): string {
  if (!isParkedOverrideKey(id))
    return `  ⚠ edit for ${id} dropped — the plan no longer has that scene`;
  const base = parkedOverrideBaseKey(id);
  return base.includes("@") && isPlainTakeKey(base)
    ? `  ⚠ edit for ${base} is parked — its split moved to a piece that already has an edit`
    : `  ⚠ edit for ${base} is parked — its words are not in this plan`;
}

export async function preflight(bin: string, hint: string): Promise<void> {
  try {
    await run(bin, ["-version"], { allowNonZero: true });
  } catch {
    try {
      await run(bin, ["--help"], { allowNonZero: true });
    } catch {
      throw new Error(`'${bin}' not found. ${hint}`);
    }
  }
}
