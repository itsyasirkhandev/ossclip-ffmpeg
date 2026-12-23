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
- Building solid matte isometric 2.5D system architecture, memory, or context-window diagrams, interactive-tab matrices, or code-native contrast and PR diff panels.

## Placement Modes and Speaker Safe Zones

Choose the screen composition mode to match how the graphic pairs with the speaker:

- **50/50 Vertical Split (`split-left`)**: Left half (`0%` to `50%` width) renders the dark graphic panel; right half (`50%` to `100%`) holds the full-height talking head. Use for hooks, 2-way code/language contrasts, vertical request flows, and compact bar charts. Fill the left half vertically with 2 to 3 generously spaced cards (`padding: 3%` to `4.5%` of frame width) and skip redundant slide-deck headers or footers.
- **Full-Canvas + Bottom-Right PiP Safe Zone (`canvas-pip-safe`)**: Full 16:9 dark graphic canvas for wide bar charts, matrices, and isometric 2.5D systems diagrams. Reserve the **bottom-right PiP dead zone (`x: 76%` to `98%`, `y: 48%` to `96%`)** for a vertical rounded-rectangle webcam overlay (~16px radius, no border or glow). Never place an axis label, legend, floating callout, or diagram node inside this dead zone.
- **Screen-Recording Callout Overlays (`screen-callout`)**: During primary-source walkthroughs (docs, benchmarks, DevTools), keep the zoomed source clean and add only surgical matte overlays (compact bullet card bottom-left, subtle cursor highlight, or small badge above the PiP).

## Color System and Spotlight-by-Dimming Rules

Keep the frame deep, matte, and surgical. Never use purple-to-pink gradients, rainbow neon glows, translucent glowing glass walls, loud wireframe grids, TRON-style bright neon box outlines, or floating glassmorphic blobs.

- **80%+ neutral discipline**: At least 80% of every frame stays matte charcoal, dark slate, and neutral gray. Contrast comes from **dimming everything else** (25% to 45% opacity on inactive rows, bars, nodes, and cards), never from glowing borders or decorative colored left-edge card stripes.
- **Canvas ground**: Pure obsidian charcoal (`#090B10` to `#0B0D11`) with optional ultra-faint architectural dot texture at 2% to 4% opacity. Never use bright neon grids or animated mesh blobs.
- **Structural surfaces**: Matte dark slate (`#131720` to `#181D27`) for cards and compact widgets, framed by quiet 1px neutral hairlines (`#222836` to `#2B3242`).
- **One semantic spotlight accent at a time**:
  - **Winner / Active / Focal**: Electric royal cobalt (`#4F8BFF` to `#60A5FA`) or a single authentic brand accent (such as Anthropic terracotta `#D97757`). Reserve it strictly for the single active winner, focal bar, routed wire, or active tab.
  - **Danger / Failure / Limit**: Solid matte signal red (`#DC2626` / `#EF4444`) strictly for failure states, memory corruption (`FREE`), `SyntaxError` callouts, opaque 3D cutoff walls, or error routing wires.
  - **Valid / Healthy / Allocation**: Matte emerald (`#22C55E` to `#4ADE80`) strictly for live valid data blocks, parser allocations, or pass states.
- **Secondary neutral data (Baseline / Competitors)**: Matte cool silver-white (`#DCE2EC` to `#E2E8F0`) for active labels and light contrast bars; muted slate (`#2E3440` for inactive blocks/bars, `#64748B` to `#8B949E` for axis ticks and secondary metrics).

## Typography, Icon Hygiene, and Zero Slide-Deck Chrome

- **Font pairing**: Clean geometric sans (`Inter` or `IBM Plex Sans`) for titles, node labels, and UI text; tabular monospace (`DejaVu Sans Mono` or `IBM Plex Mono`) for code snippets, identifiers, diff counts, and ticking numerals; optional editorial serif wordmark for a named publication or benchmark brand.
- **Scale proportionally across 720p and 1080p**: Define all font sizes, padding, and isometric `tileW`/`tileH` relative to `scale = width / 1920` (e.g., `1280x720` uses `scale = 0.667`) so layouts stay balanced at any resolution.
- **Zero slide-deck chrome**:
  - **No ALL-CAPS micro-kickers** (`CONTEXT ARCHITECTURE`, `ATTENTION PATTERNS`, `VALUE BENCHMARK`).
  - **No redundant top header bars** when a huge hero counter (`800K / 1M`), segmented tab bar (`Dense | Sparse | Compressed sparse`), or stacked `split-left` card pair already anchors the top of the frame.
  - **No bottom explanatory footer sentences** or decorative status pills (`LIVE SIM`, `1M WINDOW`, `12x12 HEAD`, `EST. DEC 2026`). Keep titles direct and human (optionally using a **two-tone semantic headline** like `Split` in white + `brain` in red).
  - **Zero em dashes (`—`)** in titles or subtitles (use commas, colons, or periods).
- **Zero horizontal jitter**: Format all animating percentages, multipliers, and counters with fixed decimal places and tabular alignment.
- **Official brand icons (square marks + fill injection)**: Fetch real SVGs via `ve iconify` / `ve iconify-fetch` (or verified brand assets). Use **square icon marks** (not wide horizontal wordmarks) inside chart rows and card headers. When recoloring dark SVGs for dark backgrounds, both replace dark hardcoded hex fills (`fill="#181818"`, `#000`) **and** inject an explicit light `fill="#DCE2EC"` on `<svg>`/`<path>` elements that omit `fill` entirely (otherwise rasterizers render them black).

## Visual Diversity and Concept-Native Graphic Invention

**HARD RULE: Never treat any chart list or archetype below as a closed menu.** Every graphic must be **generated uniquely** for the specific concept, data shape, and story beat being explained. Do **not** default to the same 3 to 4 layouts (for example, repeating bar charts, card stacks, or generic box-and-arrow diagrams) across scenes or across different videos.

- **Zero template recycling**: Both within a single multi-scene video (never repeat a layout back-to-back) and across separate projects, invent fresh spatial compositions, geometry, motion mechanics, and visual metaphors tailored to the topic.
- **Examples are inspiration, never limits**: Any listed pattern (slope charts, radars, gauges, bubble matrices, lollipops, timelines, Sankey flows, isometric diagrams) is only a starting point—never a ceiling. If a concept is better explained with a custom visual (such as a byte-level memory layout, compiler AST morph, physics spring simulation, packet-capture waterfall, state-machine transition map, flamegraph, or bespoke mechanical analogy), design and draw it from scratch.
- **Vary structure, not just colors**: Changing accent colors or labels on the same bar chart or card grid does not count as diversity. Each beat should change the camera geometry, visual encoding, spatial hierarchy, and reveal mechanic.
- **Zero back-to-back repeated chart types**: In multi-scene videos, every scene introduces a distinct spatial layout tailored to the relationship being explained.
- **Match graphic form to concept**:
  - **Rank swaps / cross-benchmark shifts**: Bento KPI strip + **Slope Chart** with curved bezier rank-crossing lines.
  - **Multi-dimensional trade-offs**: **4- to 6-Axis Radar / Spider Chart** paired with clean spec readout cards.
  - **Throughput / streaming speed**: **Live Multi-Lane Token-Streaming Race** paired with a **Semicircular Velocity Arc Gauge**.
  - **Price vs. performance / Pareto frontiers**: **4-Quadrant Bubble Matrix** paired with a **Step-Down Cost Waterfall**.
  - **Score variance / magnitude gaps**: **Precision Lollipop & Confidence-Interval Plot** paired with **Proportional Cost-Area Blocks**.
  - **Historical trends & release cadence**: **Translucent Area Curve** paired with an **Alternating Horizontal Swimlane Timeline**.
  - **Traffic splitting, pipelines & policy rollouts**: **Animated Curved Sankey Ribbon Flow** paired with a **Code-Native PR / Config Diff Panel**.
- **Invent new primitives freely**: For new domains (memory layouts, GPU tensor parallelism, B-trees, consensus protocols, compiler ASTs), design custom concept-native diagrams using the same solid matte surfaces, spotlight-by-dimming, and surgical accents.

## Core Graphic Archetypes (Baseline Grammar)

### 1. Stacked Code and Concept Contrast Cards (`split-left` 50/50)

Use this pattern in `split-left` 50/50 layouts for language contrasts (`Rust` vs. `C++`), client-server request flows, runtime internals (`Your code` vs. `Inside V8`), and PR diff reviews:

- Fill the left 50% cleanly with 2 stacked matte dark cards (`#151922`, quiet `1px` `#242A38` border, `12px` radius) and **no** slide-deck header, **no** footer sentence, and **no** vertical colored left-edge stripe.
- Top row of each card: official square icon + bold title on the left, subtle neutral pill (`borrow checker`, `JavaScript`, `C++`) on the right.
- Middle section: concise monospace code block (`3` to `5` lines) with an optional tight red-bordered inline error callout box (`error[E0382]`, `SyntaxError`) or clean status row (`compiles`).
- Bottom verdict: **massive bold display typography** (`34px` to `42px` at 1080p, `24px` to `30px` at 720p, e.g., `won't compile`, `use-after-free`, `4.2x faster`) with a crisp sub-caption (`at compile time`, `at runtime`) beside a bold solid-colored square icon badge (`#EF4444` / `#22C55E` / `#4F8BFF`) — never a tiny 12px corner pill.
- Spotlight by dimming: keep the active card at `100%` opacity and dim the inactive card to `30%` to `38%`, then flip spotlight on the next spoken beat.

### 2. Solid Matte Isometric 2.5D Systems and Memory Scene (`canvas-pip-safe`)

Use this pattern for routers, heap memory bugs (`Use-after-free`, `Split brain`), V8 parser stacks, long-context token runways, and live streaming architectures:

- **Solid opaque matte 3D geometry (never dark wireframes or glowing translucent glass)**: Give every isometric block strong, unmistakable 3-face value separation against the `#0B0D11` ground:
  - Neutral matte blocks: top face `#323846`, left face `#232833`, right face `#161A22`, subtle `1px` edge highlight `#434B5E`.
  - Solid colored hero blocks (e.g., model cube, valid memory tile, opaque cutoff wall): shaded opaque 3-face fills (cobalt `#4F8BFF` / `#3B6EF6` / `#254BB5`; crimson `#E04455` / `#B82D3D` / `#871E2B`; emerald `#34D399` / `#22A86B` / `#167A4D`). Never make a cutoff wall look like a glowing neon glass pane.
- **Diagonal orientation that protects the PiP dead zone**: Orient isometric runways and pipelines from **bottom-left toward upper-right** so the entire bottom-right PiP dead zone (`x: 76%` to `98%`, `y: 48%` to `96%`) stays naturally empty and balanced.
- **Floating open-space hero counters (no boxed HUD chrome)**: Float oversized tabular counters (`0 / 1M` -> `800K / 1M` with muted `tokens in chat` underneath, and huge red `650K` directly above the cutoff wall) cleanly in open obsidian space — skip boxed top-right progress-bar HUD cards unless a threshold meter (`0% -> 93%` with `90%` tick) is the core mechanic.
- **Compact callout flags and 3D payloads**: Use crisp dark floating flags (`said`, `told`, `discovered`, `in use`, `deleted`) with thin leader stems that dim out with a subtle `x` when evicted. Render document payloads as 3D isometric stacked white diamond paper sheets landing on target stacks.

### 3. Interactive-Tab Matrix and Vertical Trade-off Bars (`canvas-pip-safe`)

Use this pattern to explain algorithmic modes and architectural trade-offs (such as `Dense | Sparse | Compressed sparse` attention):

- Let the segmented pill tabs (`Dense` | `Sparse` | `Compressed sparse`) sit cleanly at the top-left with **no** redundant slide-deck title above them; visibly switch the active cobalt pill across beats in sync with narration.
- Render the square attention/state matrix cleanly on the left with **zero spreadsheet row/column numbers** (`0..11`). In compressed/merged modes, replace individual grid cells with **solid merged rectangular blocks** (not faint outline boxes with tiny dots) so the structural simplification is immediately obvious at a glance.
- On the upper-right (strictly above the bottom-right PiP dead zone), place **one** crisp header/icon label (`Cheap`, `Fast`) over a **single matte card containing two vertical bars** (`Quality` in crisp white/light silver vs. `Cost` in royal cobalt) with a subtle delta cue (`Slightly ↓`) — no secondary stat cards cluttering the canvas.
- Add at most one short, crisp label directly beneath the matrix (`Only nearby + picked tokens`, `Old tokens merged into blocks`).

### 4. Spotlight Horizontal Bar Chart and Table-to-Bar Morph (`canvas-pip-safe` or `split-left`)

Use this pattern for multi-model benchmarks, pricing/value comparisons, or leaderboard spotlights:

- **Direct human title, zero kickers/footnotes**: Use one clean title (`What $200 a month buys`, `Harvey Legal Agent Benchmark`) with optional muted source attribution (`Source: SemiAnalysis`) in the upper-right. No ALL-CAPS kickers, no decorative version pills, no disclaimer footers.
- **Clean open-canvas bars**: Place official square brand logos + model names on the left, faint vertical grid ticks behind the plot, and rounded bars (`4px` to `6px` radius) growing directly on obsidian (skip heavy dark track-slot boxes when clean obsidian reads sharper). Style the winning bar in electric royal cobalt (`#4F8BFF` to `#60A5FA`) and competitor bars in matte silver/muted gray (`#DCE2EC` before dimming, `#4B5563` to `#64748B` when dimmed). Support subtle dashed-outline `?` bars for unreleased/unknown peers.
- **Oversized winner numeral & floating multiplier**: Make the winning bar's right-end numeral **bold and oversized (~1.4x to 1.6x larger)** in pure white in clean open space. For ratio callouts, drop a vertical dashed guide (`[5, 5]`, `rgba(226,232,240,0.45)`) through the runner-up bar's tip, draw a thin cobalt bracket to the winner's tip, and float the multiplier (`2.4x`) as clean bold cobalt text above the bracket (never inside a solid blue pill box).
- **Table-to-bar morph**: When opening on a multi-row table, dim unrelated rows to ~30% opacity, spotlight the target row with a subtle cobalt-tinted winner cell (`rgba(79,139,255,0.16)`), and morph smoothly into the spotlight bar chart.

## Motion Choreography Rules

- **Deterministic pure rendering**: Every frame must be a pure function of `tSec` so parallel workers and seeking produce identical output.
- **Staggered spring settle**: Use smooth cubic or damped spring easing (`250ms` to `700ms` per beat) with `120ms` to `220ms` stagger between sibling bars or nodes. Never apply linear robotic motion or endless pulsing loops.
- **3-to-5-beat progressive builds**: Never dump an entire diagram at once. Change at most one focal element per 1.5s to 3.0s beat (e.g., empty memory grid -> pointer targets green `data` -> tile flips red `FREE` + `Use-after-free`; or `0/1M` runway -> fills to `800K/1M` -> opaque red `650K` wall drops -> earlier context flags dim with `x`).
- **Audio sync**: When pairing with narration, detect exact pause timestamps (for example via `ffmpeg silencedetect`) and align scene cuts, tab switches, and threshold flips to spoken beats.

## Visual Verification Checklist

Before delivering any rendered video, extract 4 to 8 keyframes across all scenes and inspect them directly:

- Zero slide-deck chrome: no ALL-CAPS micro-kickers, no redundant headers above segmented tabs or floating hero counters, no bottom disclaimer paragraphs, no decorative left-edge card stripes.
- Zero collisions with headers, adjacent nodes, or speaker safe zones (`x: 76%` to `98%`, `y: 48%` to `96%` in `canvas-pip-safe`; `x >= 50%` in `split-left`).
- Multi-scene videos use varied, concept-native layouts with no repetitive back-to-back chart templates.
- At least 80% of each frame stays matte neutral gray/charcoal with a single semantic focal accent active at a time.
- Isometric blocks look solid and opaque with crisp 3-face shading (not dark wireframes or glowing translucent glass); diagonal runways rise bottom-left to upper-right away from the PiP zone.
- Brand icons are crisp square marks with explicit light fills injected where needed; winning numerals sit in open space; zero em dashes, zero purple-neon gradients, and zero decorative badges.


## Copy Anti-Slop Rules

- **Ground every word in the take:** Quote the speaker's exact phrases, numbers, and product names. Never invent slogans, subtitles, or abstract filler (e.g., *"bringing rigor"*, *"unlocking potential"*, *"the mission"*).
- **Omit empty taglines:** Leave `TitleCard.sub` and card kickers blank when they do not add a concrete fact.
- **Resolve grounding warnings:** If `clipyk produce` prints `⚠ grounding:` warnings, rewrite the card copy using the speaker's actual wording before final delivery.

## Gotchas

- Always reset `ctx.lineWidth = 1` after drawing thick arc gauges or bold strokes so subsequent hairlines never inherit thick stroke widths.
- Stream raw RGBA frames (`Buffer.from(ctx.getImageData(0, 0, w, h).data.buffer)`) to `ffmpeg` with `stdin.write()` + `once(stdin, "drain")` backpressure instead of holding all frames in RAM.
- Keep `width` and `height` even integers for `libx264` `yuv420p` compatibility, and add `-movflags +faststart` for instant web/social playback.
- Reserve generous right margin (~22% of plot width) past the maximum bar length so oversized bold winner numerals never overlap the canvas edge or PiP dead zone.


## High-Retention Shorts Layouts & Components
- Prefer **`graphic-top`** (top 56% full-bleed graphic, bottom 44% speaker, seam captions) or **`speaker-card`** (top graphic + centered rounded bottom speaker card) for vertical `9:16` Shorts so YouTube/Reels bottom UI never covers graphics.
- Use **`behind-speaker`** for hero moments (`IdeWalkthrough`, `KineticHeadline`, `PodiumCompare`, `RadialGauge`) — `clipyk` runs local cached RVM person matting automatically when `~/.clipyk/models/rvm_mobilenetv3_fp32.onnx` is present.
- Available developer proof components: `SocialPostCard`, `BrowserDocCard`, `RadialGauge`, `PodiumCompare`, `IdeWalkthrough`, `LinkedVideoCard`, `KineticHeadline`, `FeatureMatrix`, and grouped multi-series `MetricChart` (`chartType: "grouped-bar"`).
