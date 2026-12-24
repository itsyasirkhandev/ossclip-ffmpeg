---
name: custom-video-graphics
description: Design and render bespoke, topic-driven animated video graphics from scratch using clipyk's browserless native renderer stack (takumi-js Rust JSX/Tailwind with default Twemoji, @napi-rs/canvas, @chenglou/pretext, yoga-layout, spring/camera/timeline/mesh/audio/post-FX engines, @napi-rs/webcodecs, and ffmpeg). Default path for custom explainer animations, motion graphics, and tailored video visuals without falling back to built-in scene templates.
---
# Custom Video Graphics

A self-contained workflow for designing, laying out, animating, and verifying custom motion-graphics videos from scratch using `@clipyk/renderer`'s browserless native stack (`takumi-js`, `@napi-rs/canvas`, `@chenglou/pretext`, `yoga-layout`, studio motion/timeline/mesh/audio/post-FX engines, `@napi-rs/webcodecs`, and `ffmpeg`).

## Repo Integration Rules (`clipyk`)

> **npm Scope:** Inside this monorepo, imports use `@clipyk/*`. When running standalone scripts outside the workspace, install the published packages under **`@clipyk-cli/core`**, **`@clipyk-cli/renderer`**, and **`@clipyk-cli/scenes`**.

1. **Bespoke topic-driven animations from scratch (DEFAULT for custom graphics)**:
   - Whenever the user asks to create custom motion graphics, explainer animations, or bespoke video visuals, author a dedicated TypeScript frame renderer importing from `@clipyk/renderer` and invent concept-native visuals from first principles. Do **not** fall back to built-in `scenes.json` component templates, `ve diagram` JSON specs, or `.motion` presets unless the user explicitly asks for them or you are assembling a standard `ve produce` talking-head edit.
   - Reuse `@clipyk/renderer` low-level engine primitives instead of duplicating encoding/physics boilerplate:
     - **Fast raw-RGBA FFmpeg piping (`packages/renderer/src/ffmpeg-pipe-encoder.ts`)**: `encodeFramesWithFfmpeg`, `runFfmpegFramePipe`, `buildFfmpegRawPipeArgs`, `pumpFramesToStream`. Automatically uses Bun's native Zig `FileSink` (`Bun.spawn`) when running under Bun (~1.4× faster than `node:child_process.spawn` at 1080p), falls back cleanly to `node:child_process.spawn` on Node.js, and supports `frameKey` consecutive-frame deduplication, `holdTailFrames` (`tpad=stop_mode=clone`), and explicit `-threads` budgeting.
     - **Declarative JSX/Tailwind UI & cards (`packages/renderer/src/takumi-scene.ts`)**: `drawTakumiToCanvas`, `renderTakumiRgba`, `renderTakumiPng`, `renderTakumiSvg`, `measureTakumiNode`. Renders React/JSX + `tw="..."` Tailwind trees via Rust (`takumi-js`) directly to RGBA buffers or onto a Skia canvas; `emoji` defaults to `true` (`"twemoji"`) so Unicode emoji render cleanly without system emoji fonts (pass `emoji: false` or `"openmoji"` / `"noto"` to override).
     - **Rich inline kinetic typography (`packages/renderer/src/pretext-kinetic.ts`)**: `prepareRichKineticText`, `layoutRichKineticLines`, `drawRichKineticText`, `measureRichKineticForYoga`. Browser-accurate multiline wrapping, inline pill badges, and per-line/word coordinates for kinetic captions and callouts.
     - **Declarative timeline & stagger orchestration (`packages/renderer/src/timeline-orchestrator.ts`)**: `createTimeline`, `evaluateCue`, `evaluateStagger`, `activeCueIds`. Label-anchored cues (`startSec`, `durationSec`) and deterministic grid/linear staggers.
     - **Spring physics, 2D camera & subframe motion blur (`packages/renderer/src/motion-engine.ts`)**: `solveSpring`, `springValue`, `SPRING_PRESETS`, `evaluateCamera2D`, `applyCameraTransform`, `renderFrameWithMotionBlur`.
     - **Animated Skia mesh gradients (`packages/renderer/src/mesh-gradient.ts`)**: `drawMeshGradient`, `MESH_GRADIENT_PRESETS`. Multi-orb procedural dark-mode backdrops.
     - **Audio intelligence & procedural SFX (`packages/renderer/src/audio-intelligence.ts`, `motion-sfx.ts`)**: `analyzeAudioIntelligence`, `computeFftBandsFromPcm`, `decodeAudioMonoPcm`, `classifyFormantMouths`, `runRhubarbLipSync`, `extractWordTimestamps`, and `encodeMonoWav16` for 48 kHz procedural WAV synthesis.
     - **In-process MP4 encoding (`packages/renderer/src/webcodecs-encoder.ts`)**: `createInProcessMp4Encoder`, `encodeFramesWithWebCodecs`. Encodes `@napi-rs/canvas` / RGBA `VideoFrame` buffers straight to H.264 MP4 in memory via `@napi-rs/webcodecs` with event-driven `ondequeue` backpressure (`maxQueueSize`, default `16`), `waitForQueue()`, and optional `latencyMode: "quality" | "realtime"`.
     - **Cinematic post-processing & multi-core rendering (`packages/renderer/src/post-process.ts`, `parallel-render.ts`)**: `applyPostProcessPass` (bloom, `.cube` LUTs, film grain, vignette, `rgbashift` chromatic aberration; defaults to `-preset veryfast`) and `renderParallelVideo` (frame-range worker partitioning with per-worker `payload.threads` CPU budgeting and default `-preset veryfast`).
     - **Parity graphics engines (`@clipyk/renderer`)**:
       - `vector-math`: `interpolate`, `interpolateColors`, `noise2D`, `noise3D`, `fbm2D`, SVG path math (`getPathLength`, `getPointAtLength`, `getTangentAtLength`, `evolvePath`, `cutPath`, `interpolatePath`, `warpPath`), and procedural shapes (`makeCircle`, `makeRect`, `makeTriangle`, `makePolygon`, `makeStar`, `makePie`).
       - `scene3d-shaders`: Perspective 3D projection and lit Skia mesh renderer (`projectPoint3D`, `createBoxMesh`, `createPlaneMesh`, `createCylinderMesh`, `renderMesh3D`), per-pixel fragment shader runner (`applyFragmentShader`), and 12 deterministic transitions (`renderTransitionFrame`).
       - `animation-runtimes`: GSAP-compatible fluent timeline (`createMotionTimeline`), deterministic CSS `@keyframes` evaluator (`parseCssKeyframes`, `evaluateCssKeyframes`), and browserless Lottie JSON Skia renderer (`parseLottieAnimation`, `drawLottieFrame`).
       - `audio-tts`: Audio waveform & spectrum visualizers (`visualizeAudioWaveform`, `createSmoothSvgPath`, `visualizeAudioBars`, `drawAudioSpectrum`) and pluggable TTS (`synthesizeSpeech` / `ve tts`).
     - **Fonts & layout helpers**: `packages/renderer/src/yoga-canvas-primitives.ts` (`ensureCanvasFonts`, Yoga flex helpers), `packages/renderer/src/typography-emoji.ts` (`registerClipykFonts`, vector emoji), and `@clipyk/core/browser` (`defaultTheme`).
   - Composite custom `.mp4` / alpha `.mov` clips into a larger edit via `ffmpeg` (`overlay` / `concat`).
2. **Opt-in built-in presets (for `ve produce` talk-track edits or explicit requests only)**:
   - **Built-in scene cues (`ve schema scenes --json`)**: Used by `ve produce` when assembling standard talking-head edits with `scenes.json` cues rasterized by `packages/renderer/src/yoga-canvas-scenes.ts`. Do not default to these for standalone custom motion graphics.
   - **3D isometric JSON specs (`ve diagram <spec.json>`)**: Opt-in when the user explicitly requests `ve diagram` or an `isometric-story-diagram` spec (see `.agents/skills/isometric-story-diagram/SKILL.md`).
   - **Declarative `.motion` overlays (`ve motion`)**: Opt-in for quick transparent ProRes 4444 overlays (`ve motion check|still|sheet|sound|render --alpha`) when the user explicitly asks for `.motion` DSL output (`inspectMotionScene` / `ve motion inspect` for animation-map checks).

## Core Workflow

### 1. Analyze the Topic, Format, and Visual Beats

> **First-Principles Rule:** Never default to built-in templates or recycle a fixed set of layouts. Derive a bespoke, concept-native visual structure and motion mechanic directly from the subject's mechanism, data shape, or narrative beat.

1. Identify the canvas geometry first: `1920x1080` (16:9 landscape), `1080x1920` (9:16 vertical), or `1080x1080` (square), plus any speaker PiP / facecam safe zone (for example, bottom-right `x: 76%`–`98%`, `y: 48%`–`96%` reserved).
2. Break the topic into 2–5 second visual beats where each beat communicates one concrete idea and introduces at most one primary state change or focal shift.
3. Choose a spatial metaphor tailored to the concept (physical structure, timing relationship, state transformation, containment, scale contrast) rather than forcing the topic into a generic card grid or stock chart.
4. Extract exact numbers, labels, dates, and comparisons from the topic, transcript, or source repo before writing rendering code. Never leave placeholder copy.

### 2. Establish Visual Grammar

Read the sibling [`developer-video-graphics` skill](../developer-video-graphics/SKILL.md) first for the full visual taste, obsidian-and-cobalt color system, state-driven dimming, speaker safe zones, typography, motion restraint, and anti-slop rules.

- **Canvas & surface**: Deep matte obsidian ground (`#090B10` to `#0B0D11`) with optional ultra-faint dot texture or subtle dark `drawMeshGradient` backdrop, keeping 80%+ of the frame neutral and reserving saturated accents for the single active focal subject.
- **Hierarchy**: Direct human titles (no ALL-CAPS micro-kickers, no em dashes), open-space hero numerals, and tabular-aligned numbers so count-ups never jitter horizontally.
- **State contrast**: Keep inactive/baseline elements muted (`#6B7280`, low alpha) and highlight only the active subject with a single semantic accent (`#4F8BFF` cobalt, `#22C55E` emerald, or `#EF4444` alert red).
- **Connectors & callouts**: Use `ctx.setLineDash([6, 6])` for guide lines, stems, and brackets so annotations read cleanly without visual weight, and always reset `ctx.setLineDash([])` afterward.
- **Official brand & company logos (Iconify)**: Whenever a graphic references real companies, AI models, products, or tools (for example Claude/Anthropic, Gemini, OpenAI, GitHub, React, AWS), ALWAYS search and fetch the official SVG via `ve iconify <query> --json` and `ve iconify-fetch <id> -o logo.svg`, then load it with `@napi-rs/canvas` `loadImage()`. Never hand-draw dummy or approximated brand logos. Only fall back to custom canvas vector paths when no official Iconify logo exists (and for monochrome SVGs without an explicit `fill` such as `logos:openai-icon`, inject `fill="#FFFFFF"` on dark backgrounds).

### 3. Choose Layout: `takumi-js` (JSX/Tailwind) vs. `yoga-layout`

- **Use `takumi-js` (`drawTakumiToCanvas` / `renderTakumiRgba`)** (reusing a single `Renderer` instance from `takumi-js/node` across frames so font and image caches persist) when composing declarative UI surfaces or layouts with Unicode emoji (Twemoji is enabled by default). Pass standard React elements with `tw="..."` Tailwind classes and composite directly onto your Skia canvas.
- **Use `@chenglou/pretext` (`prepareRichKineticText` + `drawRichKineticText`)** whenever you need exact line/word/fragment coordinates for word-by-word reveals or mid-sentence highlighted callouts.
- **Use `yoga-layout` or direct canvas geometry** for bespoke imperative visuals (custom diagrams, spatial simulations, timelines, or 2.5D/3D stages):
  1. Create a root `Yoga.Node` sized to `(width, height)` with safe outer padding (`6%`–`8%` of the shorter edge).
  2. Build flex containers for primary stage regions, keeping any speaker PiP box completely clear.
  3. Call `root.calculateLayout(width, height, Yoga.DIRECTION_LTR)`, read `getComputedLeft/Top/Width/Height()` into a plain TypeScript layout map, and call `root.freeRecursive()` in a `finally` block.

### 4. Choreograph and Render Frames with `@napi-rs/canvas`

1. Write a pure `drawFrame(ctx, tSec)` function where every visual element is a deterministic function of `tSec` (no mutable frame-to-frame state that breaks seeking or parallel workers).
2. Prefer `@clipyk/renderer`'s motion primitives over hand-rolled linear lerps:
   - `createTimeline` + `evaluateCue` / `evaluateStagger` for multi-beat timing and staggered reveals.
   - `springValue` / `solveSpring` (`SPRING_PRESETS`) for natural overshoot and settle.
   - `evaluateCamera2D` + `applyCameraTransform` for smooth pan/zoom/handheld motion.
   - `computeFftBandsFromPcm` when syncing visual motion to an audio track.
3. For counting numbers (percentages, multipliers, durations), interpolate from `from` to `to` with smooth easing or spring progress and format to fixed decimal places so text width stays stable.
4. For multi-phase animations, define explicit, non-overlapping beat windows (for example: setup/context reveal → primary state transition → secondary consequence/spotlight → clean hold on the resolved state).

### 5. Encode: `encodeFramesWithFfmpeg` (Fastest CPU Pipe) or `@napi-rs/webcodecs` (In-Process H.264)

- **Fastest path on CPU-only / headless Linux CI (`encodeFramesWithFfmpeg`)**:
  Benchmarked at `3.15s` warm wall (`95.36 fps`) vs. `4.52s` (`66.42 fps`) with single-worker software `@napi-rs/webcodecs` (1.44× faster on a 2 vCPU Linux VM). Use `encodeFramesWithFfmpeg` from `@clipyk/renderer` instead of hand-rolling `child_process.spawn("ffmpeg")` — it uses Bun's native Zig `FileSink` automatically (~1.4× faster at 1080p), defaults to `libx264 -preset veryfast -crf 18 -pix_fmt yuv420p -movflags +faststart`, and supports `frameKey` deduplication, `holdTailFrames` (`tpad`), multi-format output (`format: "mp4" | "mov" | "webm" | "gif" | "png-sequence" | "hls"`, `codec: "h264" | "h265" | "av1" | "vp8" | "vp9" | "prores" | "qtrle"`, `chroma444`), and explicit `-threads` budgeting:

```ts
import { encodeFramesWithFfmpeg } from "@clipyk/renderer";

await encodeFramesWithFfmpeg(
  { width: 1920, height: 1080, fps: 30, totalFrames: 300, outputPath: "out.mp4" },
  (frameIdx, timeSec) => {
    drawFrame(ctx, timeSec);
    return canvas.data();
  },
);
```

- **Zero-subprocess / hardware-accelerated H.264 path (`@napi-rs/webcodecs`)**:
  Use `encodeFramesWithWebCodecs(opts, renderFrame)` (same `{ width, height, fps, totalFrames, outputPath }` shape) when a hardware encoder is available or you want in-process MP4 encoding without spawning FFmpeg. It enforces event-driven `ondequeue` backpressure (`maxQueueSize: 16`) so 1080p renders never OOM. If you drive `createInProcessMp4Encoder` manually in a loop, always `await encoder.waitForQueue()` before calling `encoder.encodeCanvas(canvas, frameIdx)`.
- **Multi-worker parallel rendering (`renderParallelVideo`)**:
  For heavy frame renderers, split frame ranges across workers with `renderParallelVideo({ workerScriptPath, width, height, fps, totalFrames, outputPath, workers, sceneData })` (or `createDistributedRenderPlan`, `assembleRenderedSegments`, `dispatchChunk` for portable distributed chunks). Always forward `payload.threads` to `encodeFramesWithFfmpeg({ ..., threads: payload.threads }, ...)` inside the worker so parallel FFmpeg processes do not oversubscribe CPU cores.
- **Transparent alpha overlays (`.mov`)**:
  Use `alpha: true` on `encodeFramesWithFfmpeg` (lossless QuickTime RLE `argb`) or `renderMotionVideo(..., { alpha: true })` (ProRes 4444 `yuva444p10le` with `-qscale:v 9 -alpha_bits 8 -mbs_per_slice 8 -vendor apl0`, 69+ dB PSNR and ~5× faster than default `prores_ks`). For custom FFmpeg alpha compositing, use `-filter_complex "[0:v][1:v]overlay=0:0:shortest=1"`.
- Use `fps = 30` (or `60` for fast kinetic typography) and ensure `width` and `height` are even integers for `yuv420p`.

### 6. Visually Verify and Run Repo Checks

1. Render the full clip and extract 4–6 keyframes (0%, 20%, 40%, 60%, 80%, 100%) using `ffmpeg -ss <t> -i out.mp4 -frames:v 1 frame.png`.
2. Inspect the extracted PNGs directly to verify:
   - No clipped text, overlapping labels, or PiP safe-zone collisions.
   - Count-ups, transitions, and focal states land on exact target values at the final frame.
   - Contrast, emoji/icon rendering, and readability hold at both 1080p desktop and mobile sizes.
3. If modifying repository code under `packages/`, run `bun ./scripts/typecheck.ts`, `bunx --bun vp lint`, `bun ./scripts/check-sync.ts`, and `bun ./scripts/test.ts` before committing.

### 7. Studio Taste & Archiving (`ve memory`)

- Before authoring a new graphic, you may check `ve memory context --topic "<topic>" --json` to align with the creator's brand taste (`taste.md`) and pacing—do **not** clone or recycle old `graphics/<id>/` layouts for a new topic.
- After verifying a new custom graphic, archive its source script and rendered clip for reference:
  ```sh
  ve memory save-graphic <script-or-spec> --render <out.mov|mp4> --title "<title>" --tags "<csv>" --prompt "<short prompt>"
  ```

## Gotchas

- **Exact renderer API signatures**:
  - `encodeFramesWithFfmpeg(opts, renderFrame)` and `encodeFramesWithWebCodecs(opts, renderFrame)` both take two arguments, and `opts` uses `totalFrames` + `outputPath` (not `frames` or `outPath`).
  - `renderParallelVideo` takes `workerScriptPath` and `outputPath` (not `workerScript` or `outPath`), and supplies `payload.threads` to workers via `readParallelWorkerArgs()`.
  - `springValue(timeSec, { from, to, delaySec, ...SPRING_PRESETS.snappy })` requires `from` and `to` in the config object; `evaluateStagger(startSec, index, count, timeSec, opts)` evaluates one item by `index`.
  - `renderIsometricDiagramClip(diagram, outPath, opts)` and `renderSceneGraphicClip(cue, theme, frame, outPath, screenshotDataUri?, opts?)` use positional arguments (pass `ThemeSchema.parse({})` from `@clipyk/core` for the default theme).
  - `parseMotionDsl(source)` from `@clipyk/core` uses `key=value` syntax (`canvas 1920x1080 fps=30 duration=3 bg=#0b1020`, indented tracks like `opacity 0:0 0.5:1 outcubic`) and returns `{ ok, scene, errors }`.
- **WebCodecs memory safety**: Never queue hundreds of 1080p `VideoFrame`s synchronously into `createInProcessMp4Encoder` without calling `await encoder.waitForQueue()` (or use `encodeFramesWithWebCodecs`, which enforces `ondequeue` backpressure automatically) — unbounded queues can OOM (`exit -9`) on 8 GB VMs.
- **Monorepo script execution on Bun 1.5+**: Workspace packages install `@napi-rs/canvas` under `packages/renderer/node_modules`; run ad-hoc custom render scripts from `packages/renderer` (or set `NODE_PATH`) so `@napi-rs/canvas` resolves cleanly. Invoke repo scripts with a leading `./` (`bun ./scripts/test.ts`, `bun ./scripts/typecheck.ts`, `bun ./scripts/check-sync.ts`).
- Always free Yoga nodes (`root.freeRecursive()`) after extracting coordinates so long renders do not leak WASM memory.
- `@napi-rs/canvas` `canvas.data()` returns raw RGBA bytes matching `-pix_fmt rgba`; keep dimensions even for `libx264` `yuv420p`.
- Register custom fonts once before the render loop (`registerClipykFonts` / `ensureCanvasFonts`) so text measurement matches rendered glyphs.
- `computeFftBandsFromPcm`'s 4th argument is `fftSize` (a power of 2 such as `1024` or `2048`), not `totalFrames`.
- `TimelineCueSpec` uses `startSec` / `durationSec`, and `evaluateCue` returns `{ progress, ... }`.
- Target ES2022 in `tsconfig.base.json`: avoid `Array.prototype.findLast` (use `[...arr].reverse().find(...)` instead), and satisfy `noUncheckedIndexedAccess: true`.
- Unit tests in CI may run without `ffmpeg` on `PATH`; guard any `ffmpeg`-spawning test with `it.skipIf(!hasFfmpeg)`.
