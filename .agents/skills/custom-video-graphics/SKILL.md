---
name: custom-video-graphics
description: Design and render custom, topic-driven animated video graphics from scratch using yoga-layout, @napi-rs/canvas, and ffmpeg inside ossclip-ffmpeg. Use whenever asked to create custom explainer animations, motion graphics, 3D isometric architecture stories, animated benchmark tables or bar charts with multiplier callouts, milestone timelines with counting spans, or topic-tailored video overlays from a script, repo, or reference clip.
---
# Custom Video Graphics

A self-contained workflow for designing, laying out, animating, and verifying custom motion-graphics videos from scratch using `yoga-layout`, `@napi-rs/canvas`, and `ffmpeg` inside `ossclip-ffmpeg`.

## Repo Integration Rules (`ossclip-ffmpeg`)

Choose the lightest integration path that fits the topic and visual complexity:

1. **Built-in scene cues (`ve schema scenes --json`)**:
   - Use standard `scenes.json` cues when the beat fits one of the existing scene components (`TitleCard`, `StatCard`, `RuleCard`, `StrikethroughReveal`, `FlowDiagram`, `TerminalMock`, `ChatMock`, `ScreenshotFrame`, `BulletList`, `TechBadge`, `ValidationChecklist`, `UploadProgress`, `CodeCard`, `KeyShortcut`, `SplitCompare`, `AnnotationSpotlight`, `MetricChart`).
   - Do not reimplement these manually when `ve produce` already rasterizes them via `packages/renderer/src/yoga-canvas-scenes.ts`.
2. **3D isometric architecture / process stories (`ve diagram`)**:
   - Use `IsometricDiagram` JSON specs rendered with `ve diagram <spec.json> -o diagram.mp4` when the topic is a system topology, call router, request lifecycle, or multi-phase state transition.
   - Read `.agents/skills/isometric-story-diagram/SKILL.md` for the story schema (`phases`, `hud`, `dialogue`, `confidenceMeter`, `docStacks`).
3. **Declarative `.motion` overlays (`ve motion`)**:
   - Use a flat `.motion` text file when the beat is a kinetic title (`stagger`/`rise`), animated `{}` counter, progress `ring`, `repeat` grid, speed `rays`, particle `burst`, or lightweight overlay with procedural 48 kHz SFX.
   - Agent loop: `ve motion check <file> --json` → `ve motion sheet <file> -o sheet.png` (visual QA) → `ve motion render <file> --alpha -o overlay.mov` (transparent ProRes 4444 with SFX).
   - Implemented in `packages/core/src/motion-dsl.ts`, `packages/core/src/motion-eval.ts`, `packages/renderer/src/motion-canvas.ts`, and `packages/renderer/src/motion-sfx.ts`.
4. **Custom topic-driven animations from scratch**:
   - When the topic needs a bespoke visual pattern not covered by the built-in schemas (for example, a multi-column benchmark table morphing into a bar chart with `2.4x` multiplier brackets, a milestone timeline with counting day spans, or a custom product demo animation), author a dedicated TypeScript renderer module or generator script using `yoga-layout` + `@napi-rs/canvas` + `ffmpeg`.
   - Reuse existing repository helpers instead of duplicating boilerplate:
     - `packages/renderer/src/yoga-canvas-primitives.ts` for Yoga flex helpers, text measurement, rounded panels, and font registration (`ensureCanvasFonts`).
     - `packages/renderer/src/isometric-story-primitives.ts` for dark-mode isometric cards, dialogue bubbles, and meters.
     - `packages/renderer/src/isometric-diagram-render.ts` (`buildFfmpegRawPipeArgs`) for streaming raw RGBA frames into `ffmpeg`.
     - `@ossclip/core/browser` (`defaultTheme`) for shared theme tokens.
   - Composite custom `.mp4` / alpha `.mov` clips into the final edit via `ffmpeg` (`overlay` / `concat`) or expose them as a new `SceneComponentId` in `@ossclip/core` + `@ossclip/renderer` when the pattern should be reusable by `ve produce`.

## Core Workflow

### 1. Analyze the Topic, Format, and Visual Beats

1. Identify the canvas geometry first: `1920x1080` (16:9 landscape), `1080x1920` (9:16 vertical), or `1080x1080` (square), plus any speaker PiP / facecam safe zone (for example, bottom-right `~320x360` reserved).
2. Break the topic into 2-5 second visual beats where each beat communicates one concrete idea:
   - **Data comparison**: multi-column table with row highlight transitioning into a horizontal bar chart with icons, count-up numbers, and a dashed multiplier bracket (such as `2.4x`).
   - **Chronology / progression**: horizontal axis with date ticks, dashed stems, icon cards, sequential highlight frames, and a bottom span bracket counting elapsed days.
   - **System / architecture story**: 3D isometric stage with nodes, glowing directional edges, live status/confidence meters, dialogue bubbles, state color transitions, and stacked packets/documents.
   - **Code / terminal / workflow**: staggered line typing, pass/fail badges, or split before-vs-after panels.
3. Extract exact numbers, labels, dates, and comparisons from the topic, transcript, or source repo before writing rendering code. Never leave placeholder copy.

### 2. Establish Visual Grammar

- **Canvas & surface**: Deep dark background (`#090B10` to `#111622`) with subtle radial vignette or 1px grid lines (`rgba(255,255,255,0.04)`), reserving bright saturated accents for the active subject.
- **Hierarchy**: One muted uppercase eyebrow/kicker, one crisp hero title, and tabular-aligned numbers so count-ups never jitter horizontally.
- **State contrast**: Keep inactive/baseline items muted (`#6B7280`, low alpha) and highlight the active item with a saturated accent (`#4F7CFF` blue, `#14B8A6` teal, `#F59E0B` amber, `#EF4444` alert red) plus a subtle outer glow or 1.5px border.
- **Connectors & callouts**: Use `ctx.setLineDash([6, 6])` for guide lines, stems, and comparison brackets so annotations read cleanly above data without feeling heavy.
- **Official brand & company logos (Iconify)**: Whenever a graphic references real companies, AI models, products, or tools (for example Claude/Anthropic, Gemini, OpenAI, GitHub, React, AWS), ALWAYS search and fetch the official SVG via `ve iconify <query> --json` and `ve iconify-fetch <id> -o logo.svg`, then load it with `@napi-rs/canvas` `loadImage()`. Never hand-draw dummy or approximated brand logos. Only fall back to custom canvas vector paths when no official Iconify logo exists (and for monochrome SVGs without an explicit `fill` such as `logos:openai-icon`, inject `fill="#FFFFFF"` on dark backgrounds).

### 3. Compute Deterministic Layout with `yoga-layout`

Use `yoga-layout` for all non-isometric panels, headers, cards, tables, and legend rows so nothing clips or overlaps across 16:9 and 9:16:

1. Create a root `Yoga.Node` sized to `(width, height)` with safe outer padding (`6%`-`8%` of the shorter edge).
2. Build flex containers for header, main stage, and footer/caption callout, avoiding overlap with any speaker PiP box.
3. Call `root.calculateLayout(width, height, Yoga.DIRECTION_LTR)`, read `getComputedLeft/Top/Width/Height()` into a plain TypeScript layout map, and call `root.freeRecursive()` in a `finally` block.
4. For 3D isometric stages, compute the Yoga stage box first, then project `(x, y, z)` world coordinates into that box using `isoX = (x - y) * tileW`, `isoY = (x + y) * tileH - z * unitZ` and auto-fit scale to the stage bounds.

### 4. Choreograph and Render Frames with `@napi-rs/canvas`

1. Write a pure `drawFrame(ctx, state, tSec)` function where every visual element is a deterministic function of `tSec` (no mutable frame-to-frame state that breaks seeking).
2. Use smooth easing for motion and count-ups:
   - `easeOutCubic(p) = 1 - Math.pow(1 - p, 3)` for entrances, bar growth, and bracket draws.
   - `easeInOutCubic(p)` for camera/stage transitions and table-to-chart morphs.
   - Stagger item `i` with `localP = clamp01((tSec - (start + i * stagger)) / duration)`.
3. For counting numbers (percentages, multipliers, day spans), interpolate from `from` to `to` with `easeOutCubic` and format to fixed decimal places so text width stays stable.
4. For multi-phase animations, define explicit phase windows (for example: `0.0-2.5s` table + row highlight, `2.5-3.2s` morph to bar chart, `3.2-6.5s` sequential bars + count-up, `6.5-9.0s` `2.4x` dashed bracket callout).

### 5. Encode via `ffmpeg` Raw RGBA Pipe

Stream raw pixels directly from `@napi-rs/canvas` into `ffmpeg` without writing thousands of intermediate PNGs:

```ts
const args = [
  "-y",
  "-f", "rawvideo",
  "-pix_fmt", "rgba",
  "-s", `${width}x${height}`,
  "-r", String(fps),
  "-i", "pipe:0",
  "-c:v", "libx264",
  "-pix_fmt", "yuv420p",
  "-preset", "medium",
  "-crf", "16",
  "-movflags", "+faststart",
  outputPath,
];
```

- Wait for `stdin.write(canvas.data())` backpressure via `once(stdin, "drain")` before drawing the next frame.
- Use `fps = 30` (or `60` for fast kinetic typography) and ensure `width` and `height` are even integers for `yuv420p`.
- For transparent overlays intended to composite over talking-head footage, output `-c:v prores_ks -profile:v 4 -pix_fmt yuva444p10le` (`.mov`) or `-c:v libvpx-vp9 -pix_fmt yuva420p` (`.webm`), or composite directly in `ffmpeg` with `-filter_complex "[0:v][1:v]overlay=0:0:shortest=1"`.

### 6. Visually Verify and Run Repo Checks

1. Render the full clip and extract 4-6 keyframes (0%, 20%, 40%, 60%, 80%, 100%) using `ffmpeg -ss <t> -i out.mp4 -frames:v 1 frame.png`.
2. Inspect the extracted PNGs directly to verify:
   - No clipped text, overlapping labels, or PiP collisions.
   - Count-ups, bars, stems, and brackets land on exact target values at the final frame.
   - Contrast and readability hold at both 1080p desktop and mobile sizes.
3. If modifying repository code under `packages/`, run `bun run typecheck`, `bun run check`, and `bun run test` before committing.

## Gotchas

- Always free Yoga nodes (`root.freeRecursive()`) after extracting coordinates so long renders do not leak WASM memory.
- `@napi-rs/canvas` `canvas.data()` returns raw RGBA bytes matching `-pix_fmt rgba`; keep dimensions even for `libx264` `yuv420p`.
- Register custom fonts once before the render loop so text measurement matches rendered glyphs.
- Target ES2022 in `tsconfig.base.json`: avoid `Array.prototype.findLast` (use `[...arr].reverse().find(...)` instead), and satisfy `noUncheckedIndexedAccess: true`.
- Unit tests in CI may run without `ffmpeg` on `PATH`; guard any `ffmpeg`-spawning test with `it.skipIf(!hasFfmpeg)`.
