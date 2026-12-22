---
name: developer-video-graphics
description: Dark-themed developer video graphics taste, speaker placement modes, color tokens, and layout diversity rules. Use when creating animated benchmarks, data charts, architecture diagrams, or technical explainer videos.
---

# Developer Video Graphics

Visual direction, speaker placement modes, color system, typography, layout diversity, and motion choreography for dark-themed developer explainer videos, animated benchmarks, data visualizations, and system architecture diagrams.

## When to Use

- Creating animated developer explainer videos, product demos, or technical deep dives.
- Designing talking-head companion graphics using 50/50 split-screen panels or full-canvas graphics with a bottom-right webcam PiP safe zone.
- Rendering animated benchmark comparisons, spotlight bar charts, scatter/Pareto matrices, radar profiles, streaming velocity races, timelines, Sankey flows, or cost waterfalls.
- Building matte isometric 2.5D system architecture, memory, or context-window diagrams, interactive-tab matrices, or code-native contrast and PR diff panels.

## Placement Modes and Speaker Safe Zones

Choose the screen composition mode to match how the graphic pairs with the speaker:

- **50/50 Vertical Split (`split-left`)**: Left half (`0%` to `50%` width, e.g., `960x1080` on 1080p) renders the dark graphic panel; right half (`50%` to `100%`) holds the full-height talking head. Use for hooks, 2-way code/language contrasts, vertical request flows, and compact bar charts. Keep horizontal padding generous (`40px` to `56px`) and stack at most 2 to 3 cards vertically.
- **Full-Canvas + Bottom-Right PiP Safe Zone (`canvas-pip-safe`)**: Full 16:9 dark graphic canvas for wide bar charts, matrices, and isometric 2.5D systems diagrams. Reserve the **bottom-right PiP dead zone (`x: 76%` to `98%`, `y: 48%` to `96%`)** for a vertical rounded-rectangle webcam overlay (~16px radius, no border or glow). Never place an axis label, legend, floating callout, or diagram node inside this dead zone.
- **Screen-Recording Callout Overlays (`screen-callout`)**: During primary-source walkthroughs (docs, benchmarks, DevTools), keep the zoomed source clean and add only surgical matte overlays (compact bullet card bottom-left, subtle cursor highlight, or small badge above the PiP).

## Color System and Spotlight-by-Dimming Rules

Keep the frame deep, matte, and surgical. Never use purple-to-pink gradients, rainbow neon glows, loud wireframe grids, TRON-style bright neon box outlines, or floating glassmorphic blobs.

- **80%+ neutral discipline**: At least 80% of every frame stays matte charcoal, dark slate, and neutral gray. Contrast comes from **dimming everything else** (25% to 45% opacity on inactive rows, bars, nodes, and prior steps), never from glowing borders.
- **Canvas ground**: Pure obsidian charcoal (`#090B10` to `#0B0D11`) with optional ultra-faint architectural dot or crosshair texture at 3% to 5% opacity. Never use bright neon grids or animated mesh blobs behind technical diagrams.
- **Structural surfaces**: Matte dark slate (`#12161F` to `#161A22`) for cards, node faces, bar track slots, and compact widgets, framed by quiet 1px neutral hairlines (`#1C212B` to `#2A3140`). Never wrap an entire sidebar or widget card in a bright red or bright blue neon border.
- **One semantic spotlight accent at a time**:
  - **Winner / Active / Focal**: Electric royal cobalt (`#4F8BFF` to `#60A5FA`, optionally with a subtle horizontal sheen on winning bars) or a single authentic brand accent (such as terracotta `#D97757` for Anthropic). Reserve it strictly for the single active winner, focal bar, routed wire, or active tab.
  - **Danger / Failure / Limit**: Signal red (`#EF4444` to `#F43F5E`) strictly for failure states, memory corruption (`FREE`), `SyntaxError` pills, cutoff walls, or ambiguity/error routing wires.
  - **Valid / Healthy / Allocation**: Emerald (`#22C55E` to `#4ADE80`) strictly for live valid data blocks, parser allocations, or verified pass states.
- **Secondary neutral data (Baseline / Competitors)**: Matte cool silver-white (`#DCE2EC` to `#E2E8F0`) for non-winning bars and active labels; muted slate (`#2E3440` for inactive blocks/bars, `#64748B` to `#8B949E` for axis ticks, secondary metrics, and dimmed context).

## Typography and Hierarchy

- **Font pairing**: Clean geometric sans (`Inter` or `IBM Plex Sans`) for titles, node labels, and UI text; tabular monospace (`DejaVu Sans Mono` or `IBM Plex Mono`) for axis ticks, code identifiers (`get_ticket`, `prompt.md`), diff counts, and ticking numerals; optional editorial serif wordmark for a named publication or benchmark brand.
- **Zero horizontal jitter**: Format all animating percentages, multipliers, and counters with fixed decimal places and tabular alignment so digits never bounce sideways while counting up.
- **Official brand icons only**: Fetch real SVGs via `ve iconify` / `ve iconify-fetch` (or verified brand assets) for models, frameworks, and tools, and recolor any dark hardcoded fills (`fill="#181818"` etc.) to crisp light tones on dark surfaces. Never hand-draw crude approximations or use generic AI sparkle/robot clip-art.
- **Zero decorative chrome or em dashes**: Never place fake status pills (`LIVE SIM`, `DEMO`) in the top-right corner, never add unnecessary bottom ticker captions when the graphic speaks for itself, and never use em dashes (`—`) in titles or subtitles (use commas, colons, or periods). If a real benchmark version tag (`AA v1.1`, `DEC 2026`) is needed, place it inline directly beside the title in a quiet flat `#161B22` chip.

## Visual Diversity and Concept-Native Graphic Invention

**Do not reuse the same chart or diagram template across every scene or every new concept video.** The obsidian/cobalt/silver/crimson color system, placement modes, typography, and motion restraint are fixed brand grammar, while the **visual layout must be invented freshly for each concept and data structure**.

- **Zero back-to-back repeated chart types**: In multi-scene videos (60s+), every scene should introduce a distinct spatial layout tailored to the relationship being explained rather than repeating horizontal bar charts or the same 3-node isometric layout.
- **Match graphic form to concept**:
  - **Rank swaps / cross-benchmark shifts**: Bento KPI strip + **Slope Chart** with curved bezier rank-crossing lines.
  - **Multi-dimensional trade-offs**: **4- to 6-Axis Radar / Spider Chart** paired with clean spec readout cards.
  - **Throughput / streaming speed**: **Live Multi-Lane Token-Streaming Race** (discrete streaming token blocks + ticking counters) paired with a **Semicircular Velocity Arc Gauge**.
  - **Price vs. performance / Pareto frontiers**: **4-Quadrant Bubble Matrix** (bubble radius encoding speed or volume) paired with a **Step-Down Cost Waterfall**.
  - **Score variance / magnitude gaps**: **Precision Lollipop & 90% Confidence-Interval Whisker Plot** paired with **Proportional Cost-Area Blocks** (showing 10x to 50x ratios visually by area).
  - **Historical trends & release cadence**: **Translucent Area Collapse / Growth Curve** paired with an **Alternating Horizontal Swimlane Timeline**.
  - **Traffic splitting, pipelines & policy rollouts**: **Animated Curved Sankey Ribbon Flow** with moving packet dots paired with a **Code-Native PR / Config Diff Panel**.
- **Invent new primitives freely**: When a new domain arises (memory layouts, GPU tensor parallelism, database B-trees, consensus protocols, audio spectrograms, compiler ASTs), design custom concept-native diagrams using the exact same matte surfaces, 1px hairlines, spotlight-by-dimming, and surgical accents.

## Core Graphic Archetypes (Baseline Grammar)

### 1. Spotlight Bar Chart and Table-to-Bar Morph

Use this pattern for multi-model benchmarks, pricing/value comparisons, or multi-row leaderboard spotlights:

- **Standalone spotlight bars (`split-left` or `canvas-pip-safe`)**: Render 1 focal winner bar in royal cobalt (or brand accent) against muted gray/silver competitor bars, with real brand logos on the left and clean tabular values outside the bar tips. Use subtle dashed outline bars with a centered `?` for unreleased or unknown peer entries.
- **Table-to-bar morph**:
  1. Open on the full multi-row comparison table (`0%` to `25%` of clip) with primary metric on top and secondary cost/latency sub-value muted beneath each cell. Keep table borders ultra-subtle (`#1A1F2B`) with no heavy outer frame glow.
  2. Dim all unrelated rows to ~28% to 32% opacity and spotlight the target row with a crisp 2px cobalt left accent bar and a subtle cobalt-tinted winner cell (`rgba(79,139,255,0.16)`).
  3. Morph smoothly into a clean horizontal bar chart with `#12161F` track slots, `4px` to `6px` rounded bars, and staggered spring easing. Make the winning bar's end-of-bar numeral **bold and oversized (~1.4x to 1.6x larger than competitor numerals)** in pure white, sitting in open obsidian space outside the track slot.
  4. Drop a vertical dashed guide (`[5, 5]`, `rgba(226,232,240,0.45)`) through the runner-up bar's tip, draw a thin cobalt horizontal bracket to the winner's tip, and float the multiplier (`2.4x`, `1.9x`) as bold cobalt text centered above the bracket (never inside a solid blue pill box).

### 2. Stacked Code and Concept Contrast Cards

Use this pattern in `split-left` 50/50 layouts or paired panels for language contrasts (`Rust` vs. `C++`), client-server request flows, runtime internals (`Your code` vs. `Inside V8`), and PR diff reviews:

- Stack 2 to 3 matte dark cards (`#161A22`, quiet `1px` `#242936` border, `10px` to `12px` radius) with an official logo + title header, a compact pill tag (`JavaScript`, `C++`, `POST /user`, `borrow checker`), and a crisp monospace code or payload block.
- Anchor each card with an unmistakable bottom status/verdict readout (`won't compile`, `use-after-free`, `SyntaxError`, or Git/IDE diff counters `+312 -18` with 5 diff-ratio squares and checkable verification rows).
- Dim the inactive card while explaining the active card, then flip spotlight to the contrasting card on the next spoken beat.

### 3. Interactive-Tab Matrix and Toggle Diagram

Use this pattern to explain algorithmic modes, trade-offs, or architecture comparisons (for example `Dense | Sparse | Compressed sparse` attention):

- Place clean segmented pill tabs across the top (`#161A22` inactive, `#3B82F6` / `#4F8BFF` active) and visibly step the active tab across beats in sync with narration.
- Pair the primary grid/matrix visualizer on the left with a compact 2-bar metric readout (`Quality` vs. `Cost`, `Latency` vs. `Throughput`) on the upper-right, keeping the bottom-right PiP safe zone clear.
- Morph cell highlights, merged blocks, and metric bar heights smoothly on each tab transition with a single concise bottom caption describing what changed.

### 4. Isometric 2.5D Systems and Memory Scene

Use this pattern for routers, multi-agent pipelines, heap memory bugs, parser stacks, long-context eviction, and live streaming architectures:

- **Matte 2.5D isometric blocks (never neon wireframes)**: Project server stacks, memory tile grids, stacked allocation slabs, or token runways on a clean isometric grid (`isoX = (x - y) * tileW`, `isoY = (x + y) * tileH - z * unitZ`) with 3 shaded matte faces (top `#1A1F2A`, left `#131720`, right `#0E1118`) and quiet neutral 1px edges (`#2A3140`). Indicate active state using crisp white top-face icons, tiny glowing cobalt/crimson/emerald status LED slits, or a single colored tile/slab/cutoff wall rather than bright neon wireframe outlines.
- **Open canvas stage with PiP safe zone**: Spread the isometric topology across the upper-left and center stage (`canvas-pip-safe`), keeping the bottom-right corner clear for a speaker PiP when present. Place downstream tools (`<> get_ticket`, `<> device_logs`, `Read-only` lock badge) on the upper-right connected by curved bezier wires dimmed to ~30% opacity until routed.
- **Compact floating counters and threshold widgets**: Use sleek matte HUD widgets (`#11141B` fill, quiet 1px `#232936` border) for live counters (`depth 0 -> 978`, `0/1M -> 800K/1M`) or confidence meters (`0% -> 93%` with a `90%` threshold tick that snaps from muted gray to solid cobalt + checkmark when crossed).
- **Animated dashed bezier routing wires and 3D payloads**: Connect nodes with smooth curved dashed bezier paths (`[6, 5]`) animating in the direction of flow (muted slate idle, crimson on miss/error, cobalt when routed). Render document payloads (`prompt.md`) as **3D isometric stacked white diamond paper sheets** landing on the target stack, and keep floating callout pills (`Memory corruption`, `WebSocket / TCP`, `one allocation per level`) well clear of headers and adjacent nodes.

## Motion Choreography Rules

- **Deterministic pure rendering**: Every frame must be a pure function of `tSec` so parallel workers and seeking produce identical output.
- **Staggered spring settle**: Use smooth cubic or damped spring easing (`250ms` to `700ms` per beat) with `120ms` to `220ms` stagger between sibling bars or nodes. Never apply linear robotic motion or endless pulsing loops.
- **3-to-5-beat progressive builds**: Never dump an entire diagram at once. Change at most one focal element per 1.5s to 3.0s beat (e.g., empty memory grid -> pointer targets green `data` -> tile flips red `FREE` + `Use-after-free` badge; or empty 1M runway -> fills to `800K` -> red `650K` cutoff wall drops -> earlier context tags dim with `x`).
- **Audio sync**: When pairing with narration, detect exact pause timestamps (for example via `ffmpeg silencedetect`) and align scene cuts, tab switches, and threshold flips to spoken beats.

## Visual Verification Checklist

Before delivering any rendered video, extract 4 to 8 keyframes across all scenes and inspect them directly:

- Zero text, floating bubble, or label collides with headers, track-slot edges, timeline cards, adjacent nodes, or speaker safe zones (`x: 76%` to `98%`, `y: 48%` to `96%` in `canvas-pip-safe`; `x >= 50%` in `split-left`).
- Multi-scene videos use varied, concept-native layouts with no repetitive back-to-back chart templates.
- At least 80% of each frame stays matte neutral gray/charcoal with a single semantic focal accent active at a time.
- Winning numerals sit in clean open space; multiplier text floats cleanly above brackets without a pill box; dark SVG brand icons are recolored cleanly for high contrast.
- Isometric nodes look like solid matte 3D hardware/memory blocks with subtle LED/icon lighting (not TRON neon wireframes), and document stacks are isometric 3D paper sheets.
- Final frame numbers, multipliers, and progress bars land on exact verified source values, with zero em dashes, zero purple-neon gradients, zero mesh blobs, and zero decorative badges.

## Gotchas

- Always reset `ctx.lineWidth = 1` after drawing thick arc gauges or bold strokes so subsequent hairlines never inherit thick stroke widths.
- Avoid `encodeFramesWithWebCodecs` holding thousands of full-HD frames in memory at once; stream raw RGBA frames to `ffmpeg` with `stdin.write()` + `once(stdin, "drain")` backpressure for long 30fps/60fps renders.
- Keep `width` and `height` even integers for `libx264` `yuv420p` compatibility, and add `-movflags +faststart` for instant web/social playback.
- Reserve generous right margin (~22% of plot width) past the maximum bar length so oversized bold winner numerals never overlap the track slot or canvas edge.
