---
name: custom-video-graphics
description: Design and render custom, topic-driven animated video graphics from scratch using clipyk's browserless native renderer stack (takumi-js Rust JSX/Tailwind with default Twemoji, @napi-rs/canvas, @chenglou/pretext, yoga-layout, spring/camera/timeline/mesh/audio/post-FX engines, @napi-rs/webcodecs, and ffmpeg). Use whenever asked to create custom explainer animations, motion graphics, 3D isometric architecture stories, animated benchmark tables or bar charts with multiplier callouts, milestone timelines with counting spans, or topic-tailored video overlays from a script, repo, or reference clip.
---
# Custom Video Graphics

A self-contained workflow for designing, laying out, animating, and verifying custom motion-graphics videos from scratch using `@clipyk/renderer`'s browserless native stack (`takumi-js`, `@napi-rs/canvas`, `@chenglou/pretext`, `yoga-layout`, studio motion/timeline/mesh/audio/post-FX engines, `@napi-rs/webcodecs`, and `ffmpeg`).

## Repo Integration Rules (`clipyk`)

> **npm Scope:** Inside this monorepo, imports use `@clipyk/*`. When running standalone scripts outside the workspace, install the published packages under **`@clipyk-cli/core`**, **`@clipyk-cli/renderer`**, and **`@clipyk-cli/scenes`**.

Choose the lightest integration path that fits the topic and visual complexity:

1. **Built-in scene cues (`ve schema scenes --json`)**:
   - Use standard `scenes.json` cues when the beat fits one of the existing scene components (`TitleCard`, `StatCard`, `RuleCard`, `StrikethroughReveal`, `FlowDiagram`, `TerminalMock`, `ChatMock`, `ScreenshotFrame`, `BulletList`, `TechBadge`, `ValidationChecklist`, `UploadProgress`, `CodeCard`, `KeyShortcut`, `SplitCompare`, `AnnotationSpotlight`, `MetricChart`).
   - Do not reimplement these manually when `ve produce` already rasterizes them via `packages/renderer/src/yoga-canvas-scenes.ts`.
2. **3D isometric architecture / process stories (`ve diagram`)**:
   - Use `IsometricDiagram` JSON specs rendered with `ve diagram <spec.json> -o diagram.mp4` when the topic is a system topology, call router, request lifecycle, or multi-phase state transition.
   - Read `.agents/skills/isometric-story-diagram/SKILL.md` for the story schema (`phases`, `hud`, `dialogue`, `confidenceMeter`, `docStacks`).
3. **Declarative `.motion` overlays (`ve motion`)**:
   - Use a flat `.motion` text file when the beat is a kinetic title (`stagger`/`rise`), animated `{}` counter, progress `ring`, `repeat` grid, speed `rays`, particle `burst`, or lightweight overlay with procedural 48 kHz SFX.
   - Agent loop: `ve motion check <file> --json` → `ve motion sheet <file> -o sheet.png` (visual QA) → `ve motion render <file> --alpha -o overlay.mov` (transparent ProRes 4444 with SFX, tuned with `-qscale:v 9 -alpha_bits 8 -mbs_per_slice 8 -vendor apl0` and settled-tail `tpad` frame holding for 6× faster alpha export).
   - Implemented in `packages/core/src/motion-dsl.ts`, `packages/core/src/motion-eval.ts`, `packages/renderer/src/motion-canvas.ts`, and `packages/renderer/src/motion-sfx.ts`.
4. **Custom topic-driven animations from scratch**:
   - When the topic needs a bespoke visual pattern not covered by the built-in schemas (for example, a multi-column benchmark table morphing into a bar chart with `2.4x` multiplier brackets, a milestone timeline with counting day spans, a rich UI/dashboard mockup, or a custom product demo animation), author a dedicated TypeScript renderer module or generator script importing from `@clipyk/renderer`.
   - Reuse existing `@clipyk/renderer` modules instead of duplicating boilerplate:
     - **Fast raw-RGBA FFmpeg piping (`packages/renderer/src/ffmpeg-pipe-encoder.ts`)**: `encodeFramesWithFfmpeg`, `runFfmpegFramePipe`, `buildFfmpegRawPipeArgs`, `pumpFramesToStream`. Automatically uses Bun's native Zig `FileSink` (`Bun.spawn`) when running under Bun (~1.4× faster than `node:child_process.spawn` at 1080p), falls back cleanly to `node:child_process.spawn` on Node.js, and supports `frameKey` consecutive-frame deduplication, `holdTailFrames` (`tpad=stop_mode=clone`), and explicit `-threads` budgeting.
     - **Declarative JSX/Tailwind UI & cards (`packages/renderer/src/takumi-scene.ts`)**: `drawTakumiToCanvas`, `renderTakumiRgba`, `renderTakumiPng`, `renderTakumiSvg`, `measureTakumiNode`. Renders React/JSX + `tw="..."` Tailwind trees via Rust (`takumi-js`) directly to RGBA buffers or onto a Skia canvas; `emoji` defaults to `true` (`"twemoji"`) so Unicode emoji render cleanly without system emoji fonts (pass `emoji: false` or `"openmoji"` / `"noto"` to override).
     - **Rich inline kinetic typography (`packages/renderer/src/pretext-kinetic.ts`)**: `prepareRichKineticText`, `layoutRichKineticLines`, `drawRichKineticText`, `measureRichKineticForYoga`. Browser-accurate multiline wrapping, inline pill badges, and per-line/word coordinates for kinetic captions and callouts.
     - **Declarative timeline & stagger orchestration (`packages/renderer/src/timeline-orchestrator.ts`)**: `createTimeline`, `evaluateCue`, `evaluateStagger`, `activeCueIds`. Label-anchored cues (`startSec`, `durationSec`) and deterministic grid/linear staggers.
     - **Spring physics, 2D camera & subframe motion blur (`packages/renderer/src/motion-engine.ts`)**: `solveSpring`, `springValue`, `SPRING_PRESETS`, `evaluateCamera2D`, `applyCameraTransform`, `renderFrameWithMotionBlur`.
     - **Animated Skia mesh gradients (`packages/renderer/src/mesh-gradient.ts`)**: `drawMeshGradient`, `MESH_GRADIENT_PRESETS`. Multi-orb procedural dark-mode backdrops.
     - **Audio intelligence (`packages/renderer/src/audio-intelligence.ts`)**: `analyzeAudioIntelligence`, `computeFftBandsFromPcm`, `decodeAudioMonoPcm`, `classifyFormantMouths`, `runRhubarbLipSync`, `extractWordTimestamps`. Drives beat-reactive bars, camera pulses, and lip-sync cues.
     - **In-process MP4 encoding (`packages/renderer/src/webcodecs-encoder.ts`)**: `createInProcessMp4Encoder`, `encodeFramesWithWebCodecs`. Encodes `@napi-rs/canvas` / RGBA `VideoFrame` buffers straight to H.264 MP4 in memory via `@napi-rs/webcodecs` with event-driven `ondequeue` backpressure (`maxQueueSize`, default `16`), `waitForQueue()`, and optional `latencyMode: "quality" | "realtime"`.
     - **Cinematic post-processing & multi-core rendering (`packages/renderer/src/post-process.ts`, `parallel-render.ts`)**: `applyPostProcessPass` (bloom, `.cube` LUTs, film grain, vignette, `rgbashift` chromatic aberration; defaults to `-preset veryfast`) and `renderParallelVideo` (frame-range worker partitioning with per-worker `payload.threads` CPU budgeting and default `-preset veryfast`).
     - **Legacy/Yoga & isometric helpers**: `packages/renderer/src/yoga-canvas-primitives.ts` (`ensureCanvasFonts`, Yoga flex helpers, rounded panels), `packages/renderer/src/typography-emoji.ts` (`registerClipykFonts`, vector emoji), `packages/renderer/src/isometric-story-primitives.ts`, `packages/renderer/src/isometric-diagram-render.ts`, `packages/renderer/src/motion-canvas.ts` (`computeMotionFrameSchedule`), and `@clipyk/core/browser` (`defaultTheme`).
   - Composite custom `.mp4` / alpha `.mov` clips into the final edit via `ffmpeg` (`overlay` / `concat`) or expose them as a new `SceneComponentId` in `@clipyk/core` + `@clipyk/renderer` when the pattern should be reusable by `ve produce`.

## Core Workflow

### 1. Analyze the Topic, Format, and Visual Beats

> **Unique-Per-Concept Rule:** Do **not** restrict custom graphics to a small fixed set of charts or reuse the same layout for everything. The examples below are only starting points—design a unique, concept-native visual structure and motion mechanic for every beat and every video.

1. Identify the canvas geometry first: `1920x1080` (16:9 landscape), `1080x1920` (9:16 vertical), or `1080x1080` (square), plus any speaker PiP / facecam safe zone (for example, bottom-right `~320x360` reserved).
2. Break the topic into 2-5 second visual beats where each beat communicates one concrete idea:
   - **Data comparison**: multi-column table with row highlight transitioning into a horizontal bar chart with icons, count-up numbers, and a dashed multiplier bracket (such as `2.4x`).
   - **Chronology / progression**: horizontal axis with date ticks, dashed stems, icon cards, sequential highlight frames, and a bottom span bracket counting elapsed days.
   - **System / architecture story**: 3D isometric stage with nodes, glowing directional edges, live status/confidence meters, dialogue bubbles, state color transitions, and stacked packets/documents.
   - **UI / code / workflow**: Takumi JSX/Tailwind cards with Twemoji badges, Pretext inline highlighted pills, staggered line typing, or split before-vs-after panels.
3. Extract exact numbers, labels, dates, and comparisons from the topic, transcript, or source repo before writing rendering code. Never leave placeholder copy.

### 2. Establish Visual Grammar

Read the sibling [`developer-video-graphics` skill](../developer-video-graphics/SKILL.md) first for the full visual taste, obsidian-and-cobalt color system, state-driven dimming, speaker safe zones, typography, motion restraint, and anti-slop rules.

- **Canvas & surface**: Deep dark background (`#090B10` to `#111622`) or an animated `drawMeshGradient` backdrop with subtle radial vignette or 1px grid lines (`rgba(255,255,255,0.04)`), reserving bright saturated accents for the active subject.
- **Hierarchy**: One muted uppercase eyebrow/kicker, one crisp hero title, and tabular-aligned numbers so count-ups never jitter horizontally.
- **State contrast**: Keep inactive/baseline items muted (`#6B7280`, low alpha) and highlight the active item with a saturated accent (`#4F7CFF` blue, `#14B8A6` teal, `#F59E0B` amber, `#EF4444` alert red) plus a subtle outer glow or 1.5px border.
- **Connectors & callouts**: Use `ctx.setLineDash([6, 6])` for guide lines, stems, and comparison brackets so annotations read cleanly above data without feeling heavy.
- **Official brand & company logos (Iconify)**: Whenever a graphic references real companies, AI models, products, or tools (for example Claude/Anthropic, Gemini, OpenAI, GitHub, React, AWS), ALWAYS search and fetch the official SVG via `ve iconify <query> --json` and `ve iconify-fetch <id> -o logo.svg`, then load it with `@napi-rs/canvas` `loadImage()`. Never hand-draw dummy or approximated brand logos. Only fall back to custom canvas vector paths when no official Iconify logo exists (and for monochrome SVGs without an explicit `fill` such as `logos:openai-icon`, inject `fill="#FFFFFF"` on dark backgrounds).

### 3. Choose Layout: `takumi-js` (JSX/Tailwind) vs. `yoga-layout`

- **Prefer `takumi-js` (`drawTakumiToCanvas` / `renderTakumiRgba`)** (for multi-frame animated loops, reuse a `Renderer` instance from `takumi-js/node` so font and image caches persist across frames instead of calling stateless `render()` per frame) for UI cards, stat grids, glassmorphic panels, badges, and layouts with Unicode emoji (Twemoji is enabled by default). Pass standard React elements with `tw="..."` Tailwind classes and composite directly onto your Skia canvas.
- **Use `@chenglou/pretext` (`prepareRichKineticText` + `drawRichKineticText`)** whenever you need exact line/word/fragment coordinates for word-by-word reveals or mid-sentence highlighted pill badges.
- **Use `yoga-layout`** for bespoke imperative canvas layouts (charts, timelines, isometric stage bounds):
  1. Create a root `Yoga.Node` sized to `(width, height)` with safe outer padding (`6%`-`8%` of the shorter edge).
  2. Build flex containers for header, main stage, and footer/caption callout, avoiding overlap with any speaker PiP box.
  3. Call `root.calculateLayout(width, height, Yoga.DIRECTION_LTR)`, read `getComputedLeft/Top/Width/Height()` into a plain TypeScript layout map, and call `root.freeRecursive()` in a `finally` block.
  4. For 3D isometric stages, compute the Yoga stage box first, then project `(x, y, z)` world coordinates into that box using `isoX = (x - y) * tileW`, `isoY = (x + y) * tileH - z * unitZ` and auto-fit scale to the stage bounds.

### 4. Choreograph and Render Frames with `@napi-rs/canvas`

1. Write a pure `drawFrame(ctx, state, tSec)` function where every visual element is a deterministic function of `tSec` (no mutable frame-to-frame state that breaks seeking or parallel workers).
2. Prefer `@clipyk/renderer`'s motion primitives over hand-rolled linear lerps:
   - `createTimeline` + `evaluateCue` / `evaluateStagger` for multi-beat timing and staggered lists/grids.
   - `springValue` / `solveSpring` (`SPRING_PRESETS`) for natural overshoot and settle.
   - `evaluateCamera2D` + `applyCameraTransform` for smooth pan/zoom/handheld motion.
   - `computeFftBandsFromPcm` when syncing visual bars, glows, or pulses to an audio track.
3. For counting numbers (percentages, multipliers, day spans), interpolate from `from` to `to` with smooth easing or spring progress and format to fixed decimal places so text width stays stable.
4. For multi-phase animations, define explicit phase windows (for example: `0.0-2.5s` table + row highlight, `2.5-3.2s` morph to bar chart, `3.2-6.5s` sequential bars + count-up, `6.5-9.0s` `2.4x` dashed bracket callout).

### 5. Encode: `encodeFramesWithFfmpeg` (Fastest CPU Pipe) or `@napi-rs/webcodecs` (In-Process H.264)

- **Fastest path on CPU-only / headless Linux CI (`encodeFramesWithFfmpeg`)**:
  Benchmarked at `3.15s` warm wall (`95.36 fps`) vs. `4.52s` (`66.42 fps`) with single-worker software `@napi-rs/webcodecs` (1.44× faster on a 2 vCPU Linux VM). Use `encodeFramesWithFfmpeg` from `@clipyk/renderer` instead of hand-rolling `child_process.spawn("ffmpeg")` — it uses Bun's native Zig `FileSink` automatically (~1.4× faster at 1080p), defaults to `libx264 -preset veryfast -crf 18 -pix_fmt yuv420p -movflags +faststart`, and supports `frameKey` deduplication and `holdTailFrames` (`tpad`):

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
  For heavy frame renderers, split frame ranges across workers with `renderParallelVideo({ workerScriptPath, width, height, fps, totalFrames, outputPath, workers, sceneData })`. Always forward `payload.threads` to `encodeFramesWithFfmpeg({ ..., threads: payload.threads }, ...)` inside the worker so parallel FFmpeg processes do not oversubscribe CPU cores.
- **Transparent alpha overlays (`.mov`)**:
  Use `alpha: true` on `encodeFramesWithFfmpeg` (lossless QuickTime RLE `argb`) or `renderMotionVideo(..., { alpha: true })` (ProRes 4444 `yuva444p10le` with `-qscale:v 9 -alpha_bits 8 -mbs_per_slice 8 -vendor apl0`, 69+ dB PSNR and ~5× faster than default `prores_ks`). For custom FFmpeg alpha compositing, use `-filter_complex "[0:v][1:v]overlay=0:0:shortest=1"`.
- Use `fps = 30` (or `60` for fast kinetic typography) and ensure `width` and `height` are even integers for `yuv420p`.

### 6. Visually Verify and Run Repo Checks

1. Render the full clip and extract 4-6 keyframes (0%, 20%, 40%, 60%, 80%, 100%) using `ffmpeg -ss <t> -i out.mp4 -frames:v 1 frame.png`.
2. Inspect the extracted PNGs directly to verify:
   - No clipped text, overlapping labels, or PiP collisions.
   - Count-ups, bars, stems, and brackets land on exact target values at the final frame.
   - Contrast, emoji rendering, and readability hold at both 1080p desktop and mobile sizes.
3. If modifying repository code under `packages/`, run `bun ./scripts/typecheck.ts`, `bunx --bun vp lint`, `bun ./scripts/check-sync.ts`, and `bun ./scripts/test.ts` before committing.

### 7. Reuse & Save Graphics in the Studio Vault (`ve memory`)

- Before authoring a new graphic from scratch, search the creator's reusable vault with `ve memory graphics --query "<topic>" --json` (or `ve memory context --topic "<topic>" --json`) to inspect `preview.jpg` and fork an existing `source/` script or reuse a rendered `.mov`/`.mp4`.
- After verifying a new reusable graphic, save both its source code/spec and rendered clip so future chats can reuse or adapt it:
  ```sh
  ve memory save-graphic <script-or-spec> --render <out.mov|mp4> --title "<title>" --tags "<csv>" --prompt "<short prompt>"
  ```

- **Parity Graphics Engines (`@clipyk/renderer`):**
  - `vector-math`: `interpolate`, `interpolateColors`, `noise2D`, `noise3D`, `fbm2D`, SVG path math (`getPathLength`, `getPointAtLength`, `getTangentAtLength`, `evolvePath`, `cutPath`, `interpolatePath`, `warpPath`), and procedural shapes (`makeCircle`, `makeRect`, `makeTriangle`, `makePolygon`, `makeStar`, `makePie`).
  - `scene3d-shaders`: Perspective 3D projection and lit Skia mesh renderer (`projectPoint3D`, `createBoxMesh`, `createPlaneMesh`, `createCylinderMesh`, `renderMesh3D`), per-pixel fragment shader runner (`applyFragmentShader`), and 12 deterministic transitions (`renderTransitionFrame`).
  - `animation-runtimes`: GSAP-compatible fluent timeline (`createMotionTimeline`), deterministic CSS `@keyframes` evaluator (`parseCssKeyframes`, `evaluateCssKeyframes`), and browserless Lottie JSON Skia renderer (`parseLottieAnimation`, `drawLottieFrame`).
  - `audio-tts`: Audio waveform & spectrum visualizers (`visualizeAudioWaveform`, `createSmoothSvgPath`, `visualizeAudioBars`, `drawAudioSpectrum`) and pluggable TTS (`synthesizeSpeech` / `ve tts`).
  - `animation-inspector`: Deterministic `.motion` animation-map inspector (`inspectMotionScene` / `ve motion inspect`) with ASCII Gantt, dead-zone, offscreen, collision, and pacing checks.
  - Multi-format pipe encoding (`format: "mp4" | "mov" | "webm" | "gif" | "png-sequence" | "hls"`, `codec: "h264" | "h265" | "av1" | "vp8" | "vp9" | "prores" | "qtrle"`, `chroma444`) and portable distributed render plans (`createDistributedRenderPlan`, `assembleRenderedSegments`, `dispatchChunk`).

## Gotchas

- **Exact renderer API signatures**:
  - `encodeFramesWithFfmpeg(opts, renderFrame)` and `encodeFramesWithWebCodecs(opts, renderFrame)` both take two arguments, and `opts` uses `totalFrames` + `outputPath` (not `frames` or `outPath`).
  - `renderParallelVideo` takes `workerScriptPath` and `outputPath` (not `workerScript` or `outPath`), and supplies `payload.threads` to workers via `readParallelWorkerArgs()`.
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
