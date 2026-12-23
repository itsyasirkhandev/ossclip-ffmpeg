# @clipyk-cli/renderer

The browserless rendering engine behind [**clipyk**](https://github.com/itsyasirkhandev/clipyk). It renders finished videos, 3D animated isometric diagrams, declarative `.motion` graphics with procedural 48 kHz SFX, JSX/Tailwind UI cards via `takumi-js`, and inline kinetic typography via `@chenglou/pretext` without spinning up headless Chrome.

![clipyk browserless graphics engine showcase](https://raw.githubusercontent.com/itsyasirkhandev/clipyk/main/docs/site/assets/clipyk-engine-showcase.gif)

## Install

```sh
npm install @clipyk-cli/renderer @clipyk-cli/core @clipyk-cli/scenes
```

> Inside the `clipyk` monorepo this package is named `@clipyk/renderer`. Releases publish it to npm under `@clipyk-cli/renderer`. APIs move between pre-1.0 versions, so pin an exact version if you import it directly.

## Benchmark

Same 10-second `1920×1080` `30 fps` (300-frame) animated chart on a 2 vCPU `x86_64` Linux VM (7.8 GiB RAM, no GPU, Bun `1.5.0`, FFmpeg `5.1.9`):

| Engine                                                                 |  Cold  |   Warm    |   Warm FPS    | Output  |
| :--------------------------------------------------------------------- | :----: | :-------: | :-----------: | :-----: |
| `@clipyk-cli/renderer` (`@napi-rs/canvas` + FFmpeg `libx264 veryfast`) | 4.78s  | **4.24s** | **70.71 fps** | 891 KB  |
| `@clipyk-cli/renderer` (`@napi-rs/canvas` + `@napi-rs/webcodecs`)      | 14.91s | **8.98s** | **33.42 fps** | 1.02 MB |
| Remotion (`v4.0.551`, 2 workers)                                       | 16.76s |  16.80s   |   17.86 fps   | 1.50 MB |
| HyperFrames (`v0.10.63`, 2 workers)                                    | 28.24s |  17.35s   |   17.29 fps   | 174 KB  |

On CPU-only Linux CI, piping raw RGBA frames to FFmpeg (`libx264 veryfast`) is 2.12× faster than software `@napi-rs/webcodecs`. Use `@napi-rs/webcodecs` when you want zero-subprocess in-process encoding or hardware acceleration.

## What's inside

- **Production FFmpeg pipeline:** `renderProduction`, `renderCover`, `buildFfmpegFilterGraph`, `generateAssSubtitles`, and `renderProductionFfmpeg`.
- **Custom graphics engines:** `takumi-scene.ts` (Rust JSX/Tailwind with Twemoji), `pretext-kinetic.ts` (multiline inline kinetic typography), `mesh-gradient.ts`, `motion-engine.ts` (spring physics, 2D camera, motion blur), and `timeline-orchestrator.ts`.
- **Isometric 3D diagrams and `.motion` DSL:** `renderIsometricDiagramClip`, `renderIsometricDiagramSvg`, `drawMotionFrame`, `renderMotionVideo`, and `synthesizeMotionSfx`.
- **Encoding and parallel workers:** `createInProcessMp4Encoder` (`@napi-rs/webcodecs`), `buildFfmpegRawPipeArgs`, and `partitionFrameRanges` / `renderParallelVideo`.
- **Post-processing and audio intelligence:** `applyPostProcessPass` (bloom, `.cube` LUTs, grain, vignette, chromatic aberration) and `analyzeAudioIntelligence`.

![Animated 3D isometric architecture diagram rendered by clipyk](https://raw.githubusercontent.com/itsyasirkhandev/clipyk/main/docs/site/assets/diagram-demo.gif)

## Example

Partition a 300-frame render across workers or encode raw RGBA frames directly to H.264 MP4:

```ts
import {
  buildFfmpegRawPipeArgs,
  createInProcessMp4Encoder,
  partitionFrameRanges,
} from "@clipyk-cli/renderer";

// Split 300 frames evenly across 4 workers
const ranges = partitionFrameRanges(300, 4);
console.log(ranges); // [{ startFrame: 0, endFrame: 75 }, ...]

// FFmpeg raw RGBA pipe args for CPU-only Linux fast path
const args = buildFfmpegRawPipeArgs({
  width: 1920,
  height: 1080,
  fps: 30,
  outPath: "out.mp4",
});

// Or encode RGBA buffers in memory with zero FFmpeg subprocess
const encoder = createInProcessMp4Encoder({
  width: 640,
  height: 360,
  fps: 30,
  outPath: "smoke.mp4",
});
console.log(typeof args.length, typeof encoder.addRgbaFrame);
```

When rendering animated loops with `takumi-js/node`, reuse one `Renderer` instance across frames instead of constructing it per frame.

## Related packages

- [`@clipyk-cli/core`](https://www.npmjs.com/package/@clipyk-cli/core) for schemas, cut planning, and transcript timing
- [`@clipyk-cli/scenes`](https://www.npmjs.com/package/@clipyk-cli/scenes) for shared React scene components and stage geometry
- [`clipyk`](https://www.npmjs.com/package/clipyk) for the CLI (`clipyk` / `ve`), web editor, and bundled coding-agent skills

**Source and docs:** [github.com/itsyasirkhandev/clipyk](https://github.com/itsyasirkhandev/clipyk)

## License

MIT. Optional Remotion debugging carries [Remotion's own two-tier license](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md).
