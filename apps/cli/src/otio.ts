import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  parseOtioTimeline,
  serializeOtioTimeline,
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

export function runOtioExportCommand(
  workdir: string,
  opts: { out?: string; verifyRoundtrip?: boolean; json?: boolean },
): string {
  const renderPropsPath = join(workdir, "render-props.json");
  if (!existsSync(renderPropsPath)) {
    throw new Error(`render-props.json not found in ${workdir}`);
  }
  const props = JSON.parse(readFileSync(renderPropsPath, "utf8")) as RenderPropsOtioLike;
  const sourceVideo = join(workdir, "input_video.mp4");
  const outPath = opts.out ?? join(workdir, "timeline.otio");
  const serialized = serializeOtioTimeline({
    name: basename(resolve(workdir)),
    fps: props.fps ?? 30,
    sourceUrl: `file://${resolve(sourceVideo)}`,
    spans: props.spans ?? [],
    sceneCues: props.sceneCues ?? [],
    screenFocus: props.screenFocus ?? [],
  });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, serialized, "utf8");

  const roundTrip = opts.verifyRoundtrip ? parseOtioTimeline(serialized) : null;
  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          outPath,
          spans: (props.spans ?? []).length,
          roundTripVerified: Boolean(roundTrip),
          roundTripSpans: roundTrip?.spans.length ?? 0,
        },
        null,
        2,
      ),
    );
  } else {
    const suffix = roundTrip ? ` · round-trip verified (${roundTrip.spans.length} spans)` : "";
    console.log(`✓ OTIO exported → ${outPath}${suffix}`);
  }
  return outPath;
}
