import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  parseOtioTimeline,
  serializeOtioTimeline,
  type OtioRoundTripData,
  type OtioSceneCueInput,
  type OtioScreenFocusInput,
  type OtioSpanInput,
} from "@clipyk/core";

interface RenderPropsOtioLike {
  fps?: number;
  spans?: OtioSpanInput[];
  sceneCues?: OtioSceneCueInput[];
  screenFocus?: OtioScreenFocusInput[];
}

function printOtioResult(
  outPath: string,
  spanCount: number,
  roundTrip: OtioRoundTripData | null,
  json?: boolean,
): void {
  if (json) {
    console.log(
      JSON.stringify(
        {
          outPath,
          spans: spanCount,
          roundTripVerified: Boolean(roundTrip),
          roundTripSpans: roundTrip ? roundTrip.spans.length : 0,
        },
        null,
        2,
      ),
    );
    return;
  }
  const suffix = roundTrip ? ` · round-trip verified (${roundTrip.spans.length} spans)` : "";
  console.log(`✓ OTIO exported → ${outPath}${suffix}`);
}

export function runOtioExportCommand(
  workdir: string,
  opts: { out?: string; verifyRoundtrip?: boolean; json?: boolean },
): string {
  const renderPropsPath = join(workdir, "render-props.json");
  if (!existsSync(renderPropsPath)) {
    throw new Error(`render-props.json not found in ${workdir}`);
  }
  const props = JSON.parse(readFileSync(renderPropsPath, "utf8")) as RenderPropsOtioLike;
  const spans = props.spans ?? [];
  const outPath = opts.out ?? join(workdir, "timeline.otio");
  const serialized = serializeOtioTimeline({
    name: basename(resolve(workdir)),
    fps: props.fps ?? 30,
    sourceUrl: `file://${resolve(join(workdir, "input_video.mp4"))}`,
    spans,
    sceneCues: props.sceneCues ?? [],
    screenFocus: props.screenFocus ?? [],
  });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, serialized, "utf8");
  const roundTrip = opts.verifyRoundtrip ? parseOtioTimeline(serialized) : null;
  printOtioResult(outPath, spans.length, roundTrip, opts.json);
  return outPath;
}
