import { run } from "@clipyk/core";

/**
 * Whether the file has at least one audio stream. Cheap ffprobe (select only
 * audio streams) — used to gate the produce wizard's audio-workflow step so a
 * silent source never sees a menu where every option is a no-op.
 *
 * A probe failure returns false: if ffprobe cannot read the file, produce
 * will fail later with a clearer error, and hiding the step avoids a
 * pointless prompt in the meantime.
 */
export async function hasAudioStream(ffprobePath: string, path: string): Promise<boolean> {
  try {
    const { stdout } = await run(ffprobePath, [
      "-v",
      "error",
      "-select_streams",
      "a",
      "-show_entries",
      "stream=codec_type",
      "-of",
      "csv=p=0",
      path,
    ]);
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

export interface VideoDimensions {
  width: number;
  height: number;
  isLandscape: boolean;
}

/**
 * Cheap ffprobe video stream dimension check (accounting for 90/270-degree
 * phone rotation tags). Used by the produce wizard to pick smart defaults
 * (e.g., landscape screen recordings targeting 9:16 default to contain +
 * no-jump-cuts, while vertical talking-head takes stay clean).
 *
 * Returns null on folders, non-video files, or probe failures so the wizard
 * degrades cleanly without blocking.
 */
export async function probeVideoDimensions(
  ffprobePath: string,
  path: string,
): Promise<VideoDimensions | null> {
  try {
    const { stdout } = await run(ffprobePath, [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height:stream_side_data=rotation",
      "-of",
      "json",
      path,
    ]);
    const parsed: unknown = JSON.parse(stdout);
    if (typeof parsed !== "object" || parsed === null || !("streams" in parsed)) return null;
    const streams = (parsed as { streams?: unknown }).streams;
    if (!Array.isArray(streams) || streams.length === 0) return null;
    const first = streams[0] as {
      width?: unknown;
      height?: unknown;
      side_data_list?: Array<{ rotation?: unknown }>;
    };
    const rawW = typeof first.width === "number" ? first.width : Number.NaN;
    const rawH = typeof first.height === "number" ? first.height : Number.NaN;
    if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW <= 0 || rawH <= 0) return null;

    const rotationRaw = first.side_data_list?.find((s) => s.rotation !== undefined)?.rotation;
    const rotation = typeof rotationRaw === "number" ? rotationRaw : Number(rotationRaw ?? 0);
    const swapped = Number.isFinite(rotation) && Math.abs(Math.round(rotation)) % 180 === 90;
    const width = swapped ? rawH : rawW;
    const height = swapped ? rawW : rawH;
    return { width, height, isLandscape: width > height };
  } catch {
    return null;
  }
}
