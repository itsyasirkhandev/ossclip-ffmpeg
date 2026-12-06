/**
 * Post-cut caption retiming — the I/O half (pure half and the why:
 * packages/core/src/caption-retime.ts). One whisper decode of the cut audio,
 * cached in `<workdir>/caption-times.json` on the SOURCE clock, so a later
 * cut that only removes material reuses it; only restored material re-runs it.
 *
 * Never fails a produce: captions with the transcript's own stamps are what
 * every run shipped before this pass, so any error here degrades to exactly
 * that, with one line saying so.
 */
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CAPTION_TIMES_VERSION,
  compressArgs,
  coverageIsExact,
  coverageSatisfies,
  displayTimesOf,
  filterScriptStyle,
  isBloopMarker,
  remapWords,
  retimePlan,
  retimeWords,
  run,
  runWhisper,
  type AddedWord,
  type CaptionTimesFile,
  type Segment,
  type Span,
  type TimeMap,
  type Transcript,
  type Word,
} from "@ossclip/core";

const CAPTION_TIMES_BASENAME = "caption-times.json";

export interface CaptionRetimeInput {
  ffmpegPath: string;
  whisperPath: string;
  modelPath: string;
  /** Model name, recorded in the cache: a different model re-decodes. */
  model: string;
  language?: string;
  prompt?: string;
  /** The workdir's audio.wav (source clock). */
  audioPath: string;
  work: string;
  map: TimeMap;
  /**
   * The cutlist `map` was built from: its removal reasons let the retime tell
   * a word mis-stamped into a removed silence (still audible) from one a
   * speech cut threw away (caption-retime.ts, `standingOf`).
   */
  cutlist: readonly Segment[];
  transcript: Transcript;
  durationSec: number;
  /** `--blooper-marker`: a word the captions must never gain (`retimeWords`' `neverAdd`). */
  blooperMarker?: string;
  /** `analysis.silences`, for spreading crammed word times (`retimeWords`' `silences`). */
  silences?: readonly Span[];
}

export interface CaptionRetimeOutcome {
  displayTimes: Map<number, { start: number; end: number }> | null;
  /** `buildCaptionLines`' `hiddenWords`; null when the retime did not run. */
  hiddenWords: Set<number> | null;
  /**
   * Where the transcript and the cut's decode disagree (`RetimeResult`'s
   * `unheard` / `uncaptioned`), for the cut check; null when the retime did
   * not run.
   */
  unheard: number[] | null;
  uncaptioned: Word[] | null;
  /** `buildCaptionLines`' `addedWords`; null when the retime did not run. */
  addedWords: AddedWord[] | null;
  /** One line for the console and report.txt. */
  line: string;
}

function emptyRetimeOutcome(line: string): CaptionRetimeOutcome {
  return {
    displayTimes: null,
    hiddenWords: null,
    unheard: null,
    uncaptioned: null,
    addedWords: null,
    line,
  };
}

function formatRetimeSummary(
  result: ReturnType<typeof retimeWords>,
  cachedLine: string,
): string {
  const parts: string[] = [];
  if (result.kept > 0) parts.push(`, ${result.kept} kept their transcript time`);
  if (result.restored > 0) parts.push(`, ${result.restored} restored at a cut edge`);
  if (result.hidden.length > 0) parts.push(`, ${result.hidden.length} cut-off word(s) hidden`);
  if (result.spread > 0) {
    parts.push(`, ${result.spread} crammed word time(s) spread over their speech`);
  }
  if (result.added.length > 0) {
    const names = result.added.map((a) => `"${a.text}"`).join(", ");
    parts.push(`, ${result.added.length} added from the second listen (${names})`);
  }
  return `▸ captions retimed on the cut (${result.times.length} words${parts.join("")}${cachedLine})`;
}

async function decodeCutAudio(
  p: CaptionRetimeInput,
  cachePath: string,
): Promise<CaptionTimesFile["decoded"] | null> {
  const plan = retimePlan(p.map, p.durationSec);
  if (plan.length === 0) return null;
  const wav = join(p.work, "audio-cut-retime.wav");
  let built = compressArgs(p.audioPath, wav, plan);
  if (built.script) {
    built = compressArgs(p.audioPath, wav, plan, await filterScriptStyle(p.ffmpegPath));
  }
  const { args, script } = built;
  if (script) await writeFile(script.path, script.text);
  let decodedSrc: CaptionTimesFile["decoded"];
  try {
    await run(p.ffmpegPath, args);
    const decoded = await runWhisper(
      {
        whisperPath: p.whisperPath,
        modelPath: p.modelPath,
        outBase: join(p.work, "whisper-cut-retime"),
        // whisper-cli.ts keepContext: -mc 0 tripled words timed in silence here.
        keepContext: true,
        ...(p.language !== undefined ? { language: p.language } : {}),
        ...(p.prompt !== undefined ? { prompt: p.prompt } : {}),
      },
      wav,
    );
    // A word across a join goes where most of it is (remapWords).
    decodedSrc = remapWords(decoded.words, plan, { straddle: "majority" });
  } finally {
    await rm(wav, { force: true });
    if (script) await rm(script.path, { force: true });
  }
  const file: CaptionTimesFile = {
    version: CAPTION_TIMES_VERSION,
    model: p.model,
    coverage: p.map.spans.map((s) => ({ srcIn: s.srcIn, srcOut: s.srcOut })),
    decoded: decodedSrc,
  };
  await writeFile(cachePath, JSON.stringify(file));
  return decodedSrc;
}

async function loadCachedDecode(
  cachePath: string,
  map: TimeMap,
  model: string,
): Promise<{ decoded: CaptionTimesFile["decoded"]; reused: boolean } | null> {
  if (!existsSync(cachePath)) return null;
  const cached = JSON.parse(await readFile(cachePath, "utf8")) as CaptionTimesFile;
  if (!coverageSatisfies(cached, map, model)) return null;
  return { decoded: cached.decoded, reused: !coverageIsExact(cached, map) };
}

export async function retimeCaptions(p: CaptionRetimeInput): Promise<CaptionRetimeOutcome> {
  const cachePath = join(p.work, CAPTION_TIMES_BASENAME);
  const marker = p.blooperMarker;
  const retimeOpts = {
    ...(marker ? { neverAdd: (text: string) => isBloopMarker(text, marker) } : {}),
    ...(p.silences ? { silences: p.silences } : {}),
  };
  try {
    const cached = await loadCachedDecode(cachePath, p.map, p.model);
    let cachedLine = cached ? ", cached decode" : "";
    const reused = cached?.reused ?? false;
    const decodedSrc = cached ? cached.decoded : await decodeCutAudio(p, cachePath);
    if (decodedSrc === null) return emptyRetimeOutcome("▸ captions: nothing kept to retime");
    let result = retimeWords(p.transcript.words, p.map, decodedSrc, p.cutlist, retimeOpts);
    if (reused && result.unsettled > 0) {
      const fresh = await decodeCutAudio(p, cachePath);
      if (fresh !== null) {
        result = retimeWords(p.transcript.words, p.map, fresh, p.cutlist, retimeOpts);
        cachedLine = "";
      }
    }
    return {
      displayTimes: displayTimesOf(result.times),
      hiddenWords: new Set(result.hidden),
      unheard: result.unheard,
      uncaptioned: result.uncaptioned,
      addedWords: result.added,
      line: formatRetimeSummary(result, cachedLine),
    };
  } catch (err) {
    const firstLine = (err as Error).message.split("\n")[0];
    return emptyRetimeOutcome(
      `  ⚠ caption retime skipped (${firstLine}) — captions use the transcript's times`,
    );
  }
}
