---
name: developer-video-graphics
description: Visual taste, styling, theming, and motion choreography rules for professional dark-themed developer video graphics. Use whenever creating, designing, or rendering technical explainer videos, animated benchmark tables or bar charts, isometric 2.5D system architecture diagrams, live state/confidence meters, code/PR UI mockups, or developer motion graphics so outputs match high-craft studio developer aesthetics instead of generic AI slop.
---
# Developer Video Graphics

Visual direction, color system, typography, and motion choreography for dark-themed developer explainer videos, animated benchmarks, and isometric system architecture diagrams.

## When to Use

- Creating animated developer explainer videos, product demos, or technical shorts.
- Rendering animated benchmark tables, horizontal bar charts, or comparative multiplier callouts.
- Building isometric 2.5D system architecture diagrams, agent routers, request lifecycles, or state machines.
- Styling code-native UI panels, PR diff reviews, or live telemetry widgets inside video frames.

## Color System and Surface Craft

Keep the frame deep, matte, and surgical. Never use purple-to-pink gradients, rainbow neon glows, loud wireframe grids, or floating glassmorphic blobs.

- **Canvas ground**: Pure obsidian charcoal (`#090B10` to `#0B0D11`) with optional ultra-faint architectural dot or crosshair texture at 3% to 5% opacity. Never use bright neon grids or animated mesh blobs behind technical diagrams.
- **Structural surfaces**: Matte dark slate (`#12161F` to `#161A22`) for node faces, bar track slots, and UI panels, framed by crisp 1px hairlines (`#1C212B` to `#2D3545`).
- **Primary focal accent (Winner / Active / Locked)**: Electric royal cobalt (`#4F8BFF` to `#60A5FA`), optionally with a subtle left-to-right sheen on winning horizontal bars. Reserve cobalt strictly for the single active winner, routed path, or crossed threshold so the viewer's eye locks on immediately.
- **Secondary neutral data (Baseline / Competitors)**: Matte cool silver-white (`#DCE2EC` to `#E2E8F0`) for non-winning bars and active labels; muted slate (`#64748B` to `#8B949E`) for axis ticks, secondary metrics, and dimmed context.
- **Semantic alert / ambiguity / miss state**: Surgical coral-crimson (`#F43F5E` to `#FB7185`) strictly for error paths, ambiguous multi-target routing, or failed states, paired with subtle edge rims on affected nodes.
- **State-driven dimming**: Dim inactive table rows, unrouted isometric nodes, and inactive tool lists to 25% to 45% opacity. Contrast comes from dimming everything else, not from making every element bright.

## Typography and Hierarchy

- **Font pairing**: Use a clean geometric sans (`Inter` or `IBM Plex Sans`) for headings, node labels, and UI text; tabular monospace (`DejaVu Sans Mono` or `IBM Plex Mono`) for axis ticks, code identifiers (`get_ticket`, `prompt.md`), diff counts, and ticking numerals; and an optional editorial serif wordmark when referencing a named publication or benchmark brand.
- **Zero horizontal jitter**: Format all animating percentages, multipliers, and counters with fixed decimal places and tabular alignment so digits never bounce sideways while counting up.
- **Official brand icons only**: Fetch real SVGs via `ve iconify` / `ve iconify-fetch` (or verified brand assets) for models, frameworks, and tools. Never hand-draw crude approximations or use generic AI sparkle/robot clip-art.
- **No decorative chrome**: Omit uppercase wide-tracked eyebrow pills, fake terminal window traffic lights, and decorative emoji. Use tiny understated version tags (for example `AA v1.1` in a flat `#161B22` chip) only when they carry real benchmark metadata.

## Proven Scene Archetypes

### 1. Benchmark Table-to-Bar Morph

Use this pattern for multi-model or multi-system comparisons:

1. Open on the full multi-row comparison table (`0%` to `25%` of clip) with primary metric on top and secondary cost/latency sub-value muted beneath each cell.
2. Dim all unrelated rows to ~30% opacity and spotlight the target row with a crisp cobalt left border and cobalt-tinted winner cell.
3. Morph smoothly into a clean horizontal bar chart for the spotlighted row:
   - Place official model logos and names on the left, dark `#131720` background track slots spanning full axis width, and rounded bars (`4px` to `6px` radius) growing left-to-right with staggered spring easing.
   - Style the winning bar in cobalt (`#4F8BFF`) and competitor bars in matte silver-white (`#DCE2EC`).
   - Attach large bold white tabular percentages (`17.5%`, `7.2%`) directly to the right tip of each bar as it grows.
4. Once bars settle, drop a vertical 1px dashed guide (`[5, 5]`) from the runner-up bar's tip and draw a clean cobalt horizontal bracket to the winning bar with the exact multiplier callout (`2.4x`) centered above it.

### 2. Isometric 2.5D System Architecture and State Machine

Use this pattern for routers, multi-agent pipelines, caches, and distributed systems:

- **2.5D isometric server stacks**: Project hardware/service nodes on a clean isometric grid (`isoX = (x - y) * tileW`, `isoY = (x + y) * tileH - z * unitZ`) using stacked dark-slate layers (`#161A22`) with thin `#2D3545` top-edge highlights and crisp top-face glyphs.
- **Animated dashed bezier routing wires**: Connect nodes with curved dashed paths (`[6, 5]`) whose dash offset animates in the direction of data flow. Keep idle links muted slate; switch active links to crimson during ambiguity/misses and cobalt once routed.
- **Live floating speech/event bubbles**: Anchor compact single-line message bubbles (`#161A22` fill, 1px `#2D3545` border) directly above active nodes to narrate turns (`"I can't log in"`, `"VPN timeout"`, `"Connecting you to IT"`) without cluttering the stage.
- **Threshold-triggered live meter**: Pair the diagram with a compact telemetry panel displaying a large ticking numeral (`0%` -> `93%`), a horizontal progress bar, and a labeled vertical threshold tick (such as `90%`). Keep the bar muted grey below the threshold; the exact frame it crosses the threshold, snap the bar and target chip (`IT Support`) to solid cobalt (`#4F8BFF`) with a checkmark and trigger downstream routing.
- **Tactile state artifacts**: Animate concrete payloads (such as stacked white document sheets for `prompt.md`, or downstream read-only tool badges `<> get_ticket` and a cobalt lock icon) lighting up only when the routed node activates.

### 3. Code-Native Developer UI Panel

Use this pattern for code review, CI checks, or diff walkthroughs:

- Mirror real Git/IDE conventions: PR number and title header (`#482 Add analytics module`), crisp green/red diff counters (`+312 -18`) with 5 tiny diff-ratio squares, bold action prompt (`Merge?`) beside flat matte buttons, inline model decision readout, and clean unchecked-to-checked verification rows.
- Reserve safe zones (for example, bottom-right `~320x360` or full right half in 50/50 split) whenever compositing beside a talking-head speaker.

## Motion Choreography Rules

- **Deterministic pure rendering**: Every frame must be a pure function of `tSec` so parallel workers and seeking produce identical output.
- **Staggered spring settle**: Use smooth cubic or damped spring easing (`250ms` to `700ms` per beat) with `120ms` to `220ms` stagger between sibling bars or nodes. Never apply linear robotic motion or endless pulsing loops.
- **One state change per beat**: Change at most one focal element per 1.5s to 3.0s beat (dim table -> highlight row -> grow bars -> draw multiplier bracket; or emit message -> increment confidence -> cross threshold -> illuminate tools).
- **Audio sync**: When pairing with narration, detect exact pause timestamps (for example via `ffmpeg silencedetect`) and align scene cuts and threshold flips to spoken beats.

## Visual Verification Checklist

Before delivering any rendered video, extract 4 to 6 keyframes across all phases and inspect them directly:

- Every text label, axis tick, and floating bubble sits cleanly inside bounds with zero clipping or collision.
- Final frame numbers, multipliers, and progress bars land on exact verified source values.
- Active cobalt/crimson accents pop cleanly against dimmed inactive elements on the `#090B10` to `#0B0D11` ground.
- Zero purple-neon gradients, zero mesh blobs, zero decorative emojis, and zero placeholder copy appear anywhere.

## Gotchas

- Avoid `encodeFramesWithWebCodecs` holding thousands of full-HD frames in memory at once; stream raw RGBA frames to `ffmpeg` with `stdin.write()` + `once(stdin, "drain")` backpressure for long 30fps/60fps renders.
- Keep `width` and `height` even integers for `libx264` `yuv420p` compatibility, and add `-movflags +faststart` for instant web/social playback.
- Never let a bar's end-of-bar percentage label collide with the right edge of the canvas; cap bar max width at ~75% of the plot area to reserve room for large bold numerals.
