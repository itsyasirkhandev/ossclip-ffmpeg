---
name: developer-video-graphics
description: Dark-themed developer video graphics taste, speaker placement modes, color tokens, typography, motion restraint, and anti-slop rules—without fixed templates or preset chart archetypes. Use when designing bespoke motion graphics or technical explainer visuals from scratch.
---

# Developer Video Graphics

Visual taste, speaker placement modes, color discipline, typography, motion restraint, and anti-slop craft for dark-themed developer explainer videos and custom motion graphics.

This skill defines **how graphics feel**, never **what layout to copy**. Invent fresh, concept-native visuals from first principles for every topic and beat.

## When to Use

- Establishing visual taste, color discipline, typography, and motion pacing for dark-themed technical videos, demos, and explainers.
- Framing custom graphics alongside a talking-head speaker (50/50 split, full-canvas PiP safe zone, screen-recording callouts, or vertical 9:16 Shorts).
- Auditing rendered keyframes for slide-deck chrome, safe-zone collisions, contrast, and copy grounding.

## First-Principles Visual Invention (No Templates)

**Never reach for a pre-baked template, fixed chart menu, or recycled layout.** Every scene must be conceived freshly from the underlying mechanism, data structure, or story beat being explained.

- **Derive form from the subject**: Before writing a single drawing call, ask what spatial metaphor actually makes the concept click (physical structure, timing relationship, state transformation, spatial containment, scale contrast) and design custom geometry for it from scratch.
- **Zero template recycling**: Never repeat a layout back-to-back within a video, and never stamp the same recurring card stacks, bar layouts, or box-and-arrow diagrams across different projects.
- **Vary structure, not paint**: Swapping labels or accent colors on a familiar layout does not count as visual variety. Change the visual encoding, spatial hierarchy, framing, and reveal mechanic for each beat.
- **Keep taste fixed, keep form free**: The obsidian-and-cobalt palette, matte surfaces, spotlight-by-dimming discipline, clean typography, and restrained motion are fixed brand taste; the composition itself is always invented anew.

## Placement Modes and Speaker Safe Zones

Choose the screen composition mode to match how the graphic pairs with the speaker:

- **50/50 Vertical Split (`split-left`)**: Left half (`0%` to `50%` width) renders the dark graphic panel; right half (`50%` to `100%`) holds the full-height talking head. Leave generous breathing room (`padding: 3%` to `4.5%` of frame width) and skip redundant headers or footers.
- **Full-Canvas + Bottom-Right PiP Safe Zone (`canvas-pip-safe`)**: Full 16:9 dark graphic canvas with the **bottom-right PiP dead zone (`x: 76%` to `98%`, `y: 48%` to `96%`)** reserved for a vertical rounded-rectangle webcam overlay (~16px radius, no border or glow). Never place labels, legends, callouts, or key geometry inside this dead zone; orient diagonal or asymmetric compositions away from the bottom-right corner.
- **Screen-Recording Callout Overlays (`screen-callout`)**: During primary-source walkthroughs (docs, benchmarks, DevTools), keep the zoomed source clean and add only surgical matte overlays (compact callout, subtle cursor highlight, or minimal badge above the PiP).
- **Vertical 9:16 Shorts Safe Zones**:
  - Prefer **`graphic-top`** (top 56% full-bleed graphic, bottom 44% speaker, seam captions) or **`speaker-card`** (top graphic + centered rounded bottom speaker card) so YouTube/Reels bottom UI never covers graphics.
  - Use **`behind-speaker`** for hero moments when local RVM person matting (`~/.clipyk/models/rvm_mobilenetv3_fp32.onnx`) is available.

## Color System and Spotlight-by-Dimming Rules

Keep every frame deep, matte, and surgical. Never use purple-to-pink gradients, rainbow neon glows, translucent glowing glass walls, loud wireframe grids, TRON-style bright neon box outlines, or floating glassmorphic blobs.

- **80%+ neutral discipline**: At least 80% of every frame stays matte charcoal, dark slate, and neutral gray. Visual hierarchy comes from **dimming everything else** (25% to 45% opacity on inactive elements), never from glowing borders or decorative colored left-edge card stripes.
- **Canvas ground**: Pure obsidian charcoal (`#090B10` to `#0B0D11`) with optional ultra-faint architectural dot texture at 2% to 4% opacity. Never use bright neon grids or animated mesh blobs.
- **Structural surfaces**: Matte dark slate (`#131720` to `#181D27`) framed by quiet 1px neutral hairlines (`#222836` to `#2B3242`).
- **Solid matte depth (when using 2.5D/3D forms)**: Render 3D volumes as solid, opaque matte geometry with clear 3-face value separation (neutral top `#323846`, left `#232833`, right `#161A22`, quiet `1px` edge highlight `#434B5E`) rather than dark wireframes or glowing translucent panes.
- **One semantic spotlight accent at a time**:
  - **Winner / Active / Focal**: Electric royal cobalt (`#4F8BFF` to `#60A5FA`) or a single authentic brand accent (such as terracotta `#D97757`). Reserve it strictly for the single active subject, focal path, or selected state.
  - **Danger / Failure / Limit**: Solid matte signal red (`#DC2626` / `#EF4444`) strictly for failure states, errors, limits, or cutoff boundaries.
  - **Valid / Healthy / Pass**: Matte emerald (`#22C55E` to `#4ADE80`) strictly for live valid states, allocations, or pass confirmations.
- **Secondary neutral data**: Matte cool silver-white (`#DCE2EC` to `#E2E8F0`) for active labels and contrast elements; muted slate (`#2E3440` for inactive fills, `#64748B` to `#8B949E` for ticks, stems, and secondary metrics).

## Typography, Icon Hygiene, and Zero Slide-Deck Chrome

- **Font pairing**: Clean geometric sans (`Inter` or `IBM Plex Sans`) for titles, labels, and UI text; tabular monospace (`DejaVu Sans Mono` or `IBM Plex Mono`) for code, identifiers, diffs, and ticking numerals; optional editorial serif wordmark for a named publication or brand.
- **Scale proportionally across 720p and 1080p**: Define font sizes, spacing, and geometric units relative to `scale = width / 1920` (e.g., `1280x720` uses `scale = 0.667`) so layouts stay balanced at any resolution.
- **Zero slide-deck chrome**:
  - **No ALL-CAPS micro-kickers** above titles or sections.
  - **No redundant top header bars** when an oversized hero numeral, control bar, or strong visual focal point already anchors the top of the frame.
  - **No bottom explanatory footer sentences** or decorative status pills (`LIVE SIM`, version badges, date stamps). Keep titles direct and human (optionally using a clean two-tone semantic headline).
  - **Zero em dashes (`—`)** in titles or subtitles (use commas, colons, or periods).
- **Zero horizontal jitter**: Format all animating percentages, multipliers, and counters with fixed decimal places and tabular alignment.
- **Open-space callouts**: Float hero numerals, ratios, and key verdicts cleanly in open obsidian space rather than trapping them inside solid colored pill boxes or heavy HUD chrome.
- **Official brand icons (square marks + fill injection)**: Fetch real SVGs via `ve iconify` / `ve iconify-fetch` (or verified brand assets). Use **square icon marks** (not wide horizontal wordmarks) inside compact rows and headers. When recoloring dark SVGs for dark backgrounds, both replace dark hardcoded hex fills (`fill="#181818"`, `#000`) **and** inject an explicit light `fill="#DCE2EC"` on `<svg>`/`<path>` elements that omit `fill` entirely (otherwise rasterizers render them black).

## Motion Choreography Rules

- **Deterministic pure rendering**: Every frame must be a pure function of `tSec` so parallel workers and seeking produce identical output.
- **Staggered spring settle**: Use smooth cubic or damped spring easing (`250ms` to `700ms` per beat) with `120ms` to `220ms` stagger between sibling elements. Never apply linear robotic motion or endless pulsing loops.
- **Progressive 3-to-5-beat reveals**: Never dump a full visual at once. Introduce or shift at most one focal element per 1.5s to 3.0s beat so the viewer's eye follows one clear change at a time.
- **Audio sync**: When pairing with narration, detect exact pause timestamps (for example via `ffmpeg silencedetect`) and align scene cuts, state flips, and emphasis shifts to spoken beats.

## Copy Anti-Slop Rules

- **Ground every word in the take**: Quote the speaker's exact phrases, numbers, and product names. Never invent slogans, subtitles, or abstract filler (e.g., *"bringing rigor"*, *"unlocking potential"*, *"the mission"*).
- **Omit empty taglines**: Leave secondary subtitles and kickers blank when they do not add a concrete fact.
- **Resolve grounding warnings**: If `clipyk produce` prints `⚠ grounding:` warnings, rewrite the copy using the speaker's actual wording before final delivery.

## Visual Verification Checklist

Before delivering any rendered video, extract 4 to 8 keyframes across all scenes and inspect them directly:

- Zero slide-deck chrome: no ALL-CAPS micro-kickers, no redundant headers, no bottom disclaimer paragraphs, no decorative left-edge card stripes, and no decorative status pills.
- Zero collisions with titles, adjacent elements, canvas edges, or speaker safe zones (`x: 76%` to `98%`, `y: 48%` to `96%` in `canvas-pip-safe`; `x >= 50%` in `split-left`).
- Every scene uses a fresh, concept-native composition with zero back-to-back repeated layouts.
- At least 80% of each frame stays matte neutral charcoal/slate with a single semantic focal accent active at a time.
- Any 2.5D/3D solids read as opaque matte geometry with crisp 3-face shading (never dark wireframes or glowing translucent glass).
- Brand icons are crisp square marks with explicit light fills injected where needed; hero numerals sit cleanly in open space; zero em dashes and zero purple-neon gradients.

## Gotchas

- Always reset `ctx.lineWidth = 1` and `ctx.setLineDash([])` after drawing thick strokes or dashed guides so subsequent hairlines never inherit them.
- Stream raw RGBA frames to `ffmpeg` with backpressure instead of holding all frames in RAM.
- Keep `width` and `height` even integers for `libx264` `yuv420p` compatibility, and add `-movflags +faststart` for instant web/social playback.
- Dim inactive 3D solid surfaces by mixing face RGB colors toward the `#0A0C10` canvas ground instead of lowering `ctx.globalAlpha`, so inner edges never bleed through semi-transparently.
- When injecting an explicit `fill` attribute into SVGs that omit one, capture optional self-closing endings (`(\s*\/?)>`) so XML parsers do not fail.
