import { describe, expect, it } from "vite-plus/test";
import { buildOtioTimeline, parseOtioTimeline, serializeOtioTimeline } from "../src/export-otio";

describe("OpenTimelineIO (.otio) round-trip export", () => {
  it("serializes and round-trips spans, scene cues, screen focus cues, and markers", () => {
    const input = {
      name: "demo-reel",
      fps: 30,
      sourceUrl: "file:///tmp/input_video.mp4",
      spans: [
        { srcIn: 0, srcOut: 10 },
        { srcIn: 12.5, srcOut: 22.5 },
      ],
      sceneCues: [
        { id: "hook-title", layout: "blurred-behind", startSec: 0.2, endSec: 4.2 },
        { id: "take-0", layout: "plain", startSec: 4.2, endSec: 10 },
      ],
      screenFocus: [
        { id: "tap-btn", outStart: 5.0, outEnd: 7.0, rect: { x: 0.1, y: 0.2, w: 0.5, h: 0.1 } },
      ],
    };

    const doc = buildOtioTimeline(input);
    expect(doc.OTIO_SCHEMA).toBe("Timeline.1");
    expect(doc.tracks.children).toHaveLength(2);

    const json = serializeOtioTimeline(input);
    const parsed = parseOtioTimeline(json);
    expect(parsed.name).toBe("demo-reel");
    expect(parsed.fps).toBe(30);
    expect(parsed.sourceUrl).toBe(input.sourceUrl);
    expect(parsed.spans).toEqual([
      { srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 },
      { srcIn: 12.5, srcOut: 22.5, outIn: 10, outOut: 20 },
    ]);
    expect(parsed.sceneCues).toHaveLength(2);
    expect(parsed.screenFocus).toHaveLength(1);
    expect(parsed.markers.map((m) => m.name)).toEqual(["hook-title", "focus:tap-btn"]);
  });

  it("rejects non-Timeline.1 schemas", () => {
    expect(() => parseOtioTimeline(JSON.stringify({ OTIO_SCHEMA: "Clip.1" }))).toThrow(
      /Unsupported OTIO schema/,
    );
  });
});
