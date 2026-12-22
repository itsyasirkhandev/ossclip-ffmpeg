---
name: developer-video-graphics
description: Visual taste, styling, theming, layout diversity, and motion choreography rules for professional dark-themed developer video graphics. Use whenever creating, designing, or rendering technical explainer videos, animated benchmarks, data visualizations, system architecture diagrams, live telemetry widgets, code/PR UI mockups, or developer motion graphics so outputs match high-craft studio developer aesthetics with fresh concept-native layouts instead of generic AI slop.
---
# Developer Video Graphics

Visual direction, color system, typography, layout diversity, and motion choreography for dark-themed developer explainer videos, animated benchmarks, data visualizations, and system architecture diagrams.

## When to Use

- Creating animated developer explainer videos, product demos, or technical deep dives.
- Rendering animated benchmark comparisons, scatter/Pareto matrices, radar profiles, streaming velocity races, timelines, Sankey flows, or cost waterfalls.
- Building isometric 2.5D system architecture diagrams, agent routers, request lifecycles, or state machines.
- Styling code-native UI panels, PR diff reviews, or live telemetry widgets inside video frames.

## Color System and Surface Craft

Keep the frame deep, matte, and surgical. Never use purple-to-pink gradients, rainbow neon glows, loud wireframe grids, TRON-style bright neon box outlines, or floating glassmorphic blobs.

- **Canvas ground**: Pure obsidian charcoal (`#090B10` to `#0B0D11`) with optional ultra-faint architectural dot or crosshair texture at 3% to 5% opacity. Never use bright neon grids or animated mesh blobs behind technical diagrams.
- **Structural surfaces**: Matte dark slate (`#12161F` to `#161A22`) for node faces, bar track slots, and compact widgets, framed by quiet 1px neutral hairlines (`#1C212B` to `#2A3140`). Never wrap an entire sidebar or widget card in a bright red or bright blue neon border.
- **Primary focal accent (Winner / Active / Locked)**: Electric royal cobalt (`#4F8BFF` to `#60A5FA`), optionally with a subtle horizontal sheen on winning bars. Reserve cobalt strictly for the single active winner, routed dashed wire, crossed threshold meter fill, or active node LED strip.
- **Secondary neutral data (Baseline / Competitors)**: Matte cool silver-white (`#DCE2EC` to `#E2E8F0`) for non-winning bars and active labels; muted slate (`#64748B` to `#8B949E`) for axis ticks, secondary metrics, and dimmed context.
- **Semantic alert / ambiguity / miss state**: Surgical coral-crimson (`#F43F5E` to `#FB7185`) strictly for error/ambiguity dashed routing wires and subtle node status accents.
- **State-driven dimming**: Dim inactive table rows, unrouted isometric nodes, and inactive tool lists to 25% to 45% opacity. Contrast comes from dimming everything else, not from glowing borders.

## Typography and Hierarchy

- **Font pairing**: Clean geometric sans (`Inter` or `IBM Plex Sans`) for titles, node labels, and UI text; tabular monospace (`DejaVu Sans Mono` or `IBM Plex Mono`) for axis ticks, code identifiers (`get_ticket`, `prompt.md`), diff counts, and ticking numerals; optional editorial serif wordmark for a named publication or benchmark brand.
- **Zero horizontal jitter**: Format all animating percentages, multipliers, and counters with fixed decimal places and tabular alignment so digits never bounce sideways while counting up.
- **Official brand icons only**: Fetch real SVGs via `ve iconify` / `ve iconify-fetch` (or verified brand assets) for models, frameworks, and tools, and recolor any dark hardcoded fills (`fill="#181818"` etc.) to crisp light tones on dark surfaces. Never hand-draw crude approximations or use generic AI sparkle/robot clip-art.
- **Zero decorative chrome or em dashes**: Never place fake status pills (`LIVE SIM`, `DEMO`) in the top-right corner, never add unnecessary bottom ticker captions when the graphic speaks for itself, and never use em dashes (`—`) in titles or subtitles (use commas, colons, or periods). If a real benchmark version tag (`AA v1.1`, `DEC 2026`) is needed, place it inline directly beside the title in a quiet flat `#161B22` chip.

## Visual Diversity and Concept-Native Graphic Invention

**Do not reuse the same chart or diagram template across every scene or every new concept video.** The obsidian/cobalt/silver/crimson color system, typography, and motion restraint are fixed brand grammar, while the **visual layout must be invented freshly for each concept and data structure**.

- **Zero back-to-back repeated chart types**: In multi-scene videos (60s+), every scene should introduce a distinct spatial layout tailored to the relationship being explained rather than repeating horizontal bar charts or the same 3-node isometric layout.
- **Match graphic form to concept**:
  - **Rank swaps / cross-benchmark shifts**: Bento KPI strip + **Slope Chart** with curved bezier rank-crossing lines.
  - **Multi-dimensional trade-offs**: **4- to 6-Axis Radar / Spider Chart** paired with clean spec readout cards.
  - **Throughput / streaming speed**: **Live Multi-Lane Token-Streaming Race** (discrete streaming token blocks + ticking counters) paired with a **Semicircular Velocity Arc Gauge**.
  - **Price vs. performance / Pareto frontiers**: **4-Quadrant Bubble Matrix** (bubble radius encoding speed or volume) paired with a **Step-Down Cost Waterfall**.
  - **Score variance / magnitude gaps**: **Precision Lollipop & 90% Confidence-Interval Whisker Plot** paired with **Proportional Cost-Area Blocks** (showing 10x to 50x ratios visually by area).
  - **Historical trends & release cadence**: **Translucent Area Collapse / Growth Curve** paired with an **Alternating Horizontal Swimlane Timeline**.
  - **Traffic splitting, pipelines & policy rollouts**: **Animated Curved Sankey Ribbon Flow** with moving packet dots paired with a **Code-Native PR / Config Diff Panel**.
- **Invent new primitives freely**: When a new domain arises (memory layouts, GPU tensor parallelism, database B-trees, consensus protocols, audio spectrograms, compiler ASTs), design custom concept-native diagrams using the exact same matte surfaces, 1px hairlines, state-driven dimming, and surgical cobalt/crimson accents.

## Core Scene Archetypes (Baseline Grammar)

### 1. Benchmark Table-to-Bar Morph

Use this pattern for multi-model or multi-system comparisons:

1. Open on the full multi-row comparison table (`0%` to `25%` of clip) with primary metric on top and secondary cost/latency sub-value muted beneath each cell. Keep table borders ultra-subtle (`#1A1F2B`) with no heavy outer frame glow.
2. Dim all unrelated rows to ~28% to 32% opacity and spotlight the target row with a crisp 2px cobalt left accent bar and a subtle cobalt-tinted winner cell (`rgba(79,139,255,0.16)`).
3. Morph smoothly into a clean horizontal bar chart for the spotlighted row:
   - Place official model logos and names on the left, subtle `#12161F` track slots behind the bars, and rounded bars (`4px` to `6px` radius) growing left-to-right with staggered spring easing.
   - Style the winning bar in royal cobalt (`#4F8BFF` -> `#6FA3FF` subtle horizontal sheen) and competitor bars in matte silver-white (`#DCE2EC`).
   - Make the winning bar's end-of-bar numeral **bold and oversized (~1.4x to 1.6x larger than competitor numerals)** in pure white, positioned cleanly outside the right end of the bar with zero track-slot border cutting through the digits (cap bar max width and track slot cleanly so the numeral always sits in open obsidian space).
4. Once bars settle, drop a crisp vertical dashed guide (`[5, 5]`, `rgba(226,232,240,0.45)`) from the bracket all the way down through the runner-up bar's tip, and draw a thin cobalt horizontal bracket to the winning bar's tip. Render the multiplier (`2.4x`, `1.9x`) as **clean floating bold cobalt text** centered above the bracket, never trapped inside a solid blue pill box.

### 2. Isometric 2.5D System Architecture and State Machine

Use this pattern for routers, multi-agent pipelines, caches, and distributed systems:

- **Matte 2.5D isometric server stacks (never neon wireframes)**: Project server stacks on a clean isometric grid (`isoX = (x - y) * tileW`, `isoY = (x + y) * tileH - z * unitZ`) with 3 shaded matte faces (top `#1A1F2A`, left `#131720`, right `#0E1118`) and quiet neutral 1px edges (`#2A3140`). Indicate active state using crisp white top-face icons, tiny glowing cobalt/crimson status LED slits on the front face of the stack, and subtle edge brightness rather than bright neon wireframe outlines around the whole cube.
- **Open canvas stage (never a giant sidebar card)**: Spread the isometric topology across the full frame. Place downstream read-only tools (`<> get_ticket`, `<> device_logs`, `Read-only` lock badge) directly on the right side of the canvas connected by subtle curved bezier wires from the active node, dimming them to ~30% opacity until the route locks in.
- **Compact floating confidence/threshold widget**: Dock a sleek, compact horizontal meter panel (`~360x110px`, `#11141B` fill, quiet 1px `#232936` neutral border) at the bottom-center or bottom-right of the open stage. Inside, show only the large tabular percentage (`0%` -> `93%`) on the top-left, the target chip (`IT Support` / `KV Cache Hit`) on the top-right, and a horizontal progress bar with a vertical threshold tick (`90%`) underneath. Keep the bar muted neutral grey below the threshold; the exact frame it crosses `90%`, snap the bar and target chip to solid cobalt (`#4F8BFF`) with a crisp checkmark and trigger downstream routing.
- **Animated dashed bezier routing wires**: Connect nodes with smooth curved dashed bezier paths (`[6, 5]`) whose dash offset animates in the direction of data flow. Keep idle links faint muted slate; switch active links to crimson during ambiguity/misses and royal cobalt once routed.
- **3D isometric document stacks and collision-free bubbles**: Render document payloads (`prompt.md`) as **3D isometric stacked white diamond paper sheets** landing directly on the top face of the target server stack (never a flat 2D square icon), with a clean `prompt.md` label floating above. Keep every floating speech/event bubble (`#141821` fill, 1px `#2A3140` border) at least `40px` below any header title and well clear of adjacent nodes.

### 3. Code-Native Developer UI Panel

Use this pattern for code review, CI checks, or diff walkthroughs:

- Mirror real Git/IDE conventions: PR number and title header (`#482 Add analytics module`), crisp green/red diff counters (`+312 -18`) with 5 tiny diff-ratio squares, bold action prompt (`Merge?`) beside flat matte buttons, inline model decision readout, and clean unchecked-to-checked verification rows.
- Reserve safe zones (for example, bottom-right `~320x360` or full right half in 50/50 split) whenever compositing beside a talking-head speaker or pairing with a Sankey / telemetry diagram.

## Motion Choreography Rules

- **Deterministic pure rendering**: Every frame must be a pure function of `tSec` so parallel workers and seeking produce identical output.
- **Staggered spring settle**: Use smooth cubic or damped spring easing (`250ms` to `700ms` per beat) with `120ms` to `220ms` stagger between sibling bars or nodes. Never apply linear robotic motion or endless pulsing loops.
- **One state change per beat**: Change at most one focal element per 1.5s to 3.0s beat (dim table -> highlight row -> grow bars -> draw multiplier bracket; or emit message -> increment confidence -> cross threshold -> drop isometric paper stack -> illuminate downstream tools).
- **Audio sync**: When pairing with narration, detect exact pause timestamps (for example via `ffmpeg silencedetect`) and align scene cuts and threshold flips to spoken beats.

## Visual Verification Checklist

Before delivering any rendered video, extract 4 to 8 keyframes across all scenes and inspect them directly:

- Zero text, floating bubble, or label collides with headers, track-slot edges, timeline cards, or adjacent nodes.
- Multi-scene videos use varied, concept-native layouts with no repetitive back-to-back chart templates.
- Winning numerals sit in clean open space; multiplier text floats cleanly above brackets without a pill box; dark SVG brand icons are recolored cleanly for high contrast.
- Isometric nodes look like solid matte 3D hardware stacks with subtle LED/icon lighting (not TRON neon wireframes), and document stacks are isometric 3D paper sheets.
- Final frame numbers, multipliers, and progress bars land on exact verified source values, with zero em dashes, zero purple-neon gradients, zero mesh blobs, and zero decorative badges.

## Gotchas

- Always reset `ctx.lineWidth = 1` after drawing thick arc gauges or bold strokes so subsequent hairlines never inherit thick stroke widths.
- Avoid `encodeFramesWithWebCodecs` holding thousands of full-HD frames in memory at once; stream raw RGBA frames to `ffmpeg` with `stdin.write()` + `once(stdin, "drain")` backpressure for long 30fps/60fps renders.
- Keep `width` and `height` even integers for `libx264` `yuv420p` compatibility, and add `-movflags +faststart` for instant web/social playback.
- Reserve generous right margin (~22% of plot width) past the maximum bar length so oversized bold winner numerals never overlap the track slot or canvas edge.
