---
name: isometric-story-diagram
description: Author and render dark-mode 3D isometric story-driven architecture diagrams with Yoga Layout HUD cards, multi-turn chat bubbles, confidence meters, traveling badges, and timed state transitions using `ve diagram <spec.json>`.
---
# Isometric 3D Story Diagram Workflow

Use this full-stop workflow whenever generating animated dark-mode 3D isometric technical diagrams (such as call routers, agent pipelines, multi-turn routing decisions, or tool-calling architectures) in `ossclip`.

## Full-Stop Workflow

1. **Inspect the reference fixture** (`fixtures/call-router-diagram.json`) to see the exact `1166x620` (or `1920x1080`) coordinate system, node kinds, and `story` timeline structure.
2. **Choose 3D isometric node kinds**:
   - `"caller"` — 3D shaded person silhouette with smartphone and animated green sound waves.
   - `"server-stack"` — 3-blade isometric server rack with glowing LEDs and perspective bot head (`blue`, `red`, or idle `slate`).
   - `"decision-model"` — Low-profile isometric plinth with glowing 4-point star (`✦`) that pulses on `pulse` keyframes.
   - `"paper-stack"` — Extruding 3D stack of document sheets driven by `progress` (`0` → `1`).
   - `"database"` — 3D isometric cylinder with ring grooves and active highlight.
3. **Define multi-phase `keyframes` on nodes and edges**:
   - Use `{ atSec, accent, active, dashed }` on edges and `{ atSec, accent, active, pulse, progress }` on nodes to smoothly animate transitions (e.g. `0s` idle → `1.5s` `red` routing error → `6.8s` idle → `13.5s` `blue` active → `43s` handoff).
4. **Configure `story` HUD widgets (laid out with Yoga Layout)**:
   - `chatBubbles`: Attach multi-turn `{ atSec, untilSec, text, icon: "dots" | "user" | "bot" }` bubbles to any `targetNodeId`.
   - `confidenceMeter`: Animate a live percentage counter (`0%` → `93%`) with a `thresholdPct` tick mark (e.g. `90%`) and target status pill (`✓ IT Support`).
   - `travelingBadges`: Slide a glowing `"phone"` or `"packet"` badge along a curved Bezier edge between `startSec` and `endSec`.
   - `hudChips`: Place Yoga-measured `"doc"`, `"code"` (`<>`), or `"lock"` pills connected to nodes with `activeAtSec`.
5. **Preview and render deterministically**:
   ```sh
   bun run ve diagram <spec.json> --preview-png preview.png -o diagram.mp4
   ```
   Inspect `preview.png` before encoding or compositing into `ve produce`.
