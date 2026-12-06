---
name: ossclip-video-editor
description: Direct and execute full video editing (highlights, region zooms, credential/PII blur, and cuts) using Antigravity's native video understanding paired with ossclip's deterministic FFmpeg tools (`ossclip agent inspect|frames|plan|preview|render`). Use whenever a user hands you a video to edit, highlight, zoom, or redact secrets.
---

# ossclip Video Editor (Agent-Directed Workflow)

You are the **video director**. You watch and understand the source video natively, decide *what* matters and *what* must be redacted, and delegate every pixel operation to `ossclip`'s deterministic FFmpeg tools. Never hand-craft fragile FFmpeg filtergraphs when `ossclip agent` handles redactions, spotlight/box highlights, smooth region zooms, and cuts deterministically.

## Core Loop

Always follow this 5-step loop:

1. **Inspect** — probe dimensions, duration, fps, and initialize the workdir:
   ```sh
   ossclip agent inspect <video.mp4>
   ```
   Save the returned `workdir` path. Every subsequent command accepts either `<video.mp4>` or `<workdir>`.

2. **Watch + Pinpoint Coordinates (optional grid)** — watch the entire video natively to identify:
   - Important moments worth zooming into or spotlighting (code lines, terminal commands, UI buttons, metrics, charts).
   - Sensitive data that must be blurred/pixelated/boxed (API keys, PATs, passwords, emails, private URLs, `.env` files, personal info).
   - Dead air, flubs, or sections to cut.

   Whenever you need exact normalized `[x, y, w, h]` coordinates (`0.0` to `1.0` from top-left) at specific timestamps, extract grid-overlaid frames:
   ```sh
   ossclip agent frames <workdir> --at 4.2,12.5,28.0 --grid
   ```
   Inspect the returned JPEGs: white grid lines sit at `0.1, 0.2, ..., 0.9`, and the cyan center lines sit at `0.5`.

3. **Apply Edit Plan** — pipe a structured JSON plan into `ossclip agent plan`:
   ```sh
   ossclip agent plan <workdir> --stdin << 'EOF'
   {
     "mode": "replace",
     "redactions": [
       {
         "id": "blur-pat-token",
         "srcStart": 10.5,
         "srcEnd": 18.0,
         "rect": { "x": 0.18, "y": 0.41, "w": 0.44, "h": 0.06 },
         "style": "blur",
         "label": "github-pat"
       }
     ],
     "focusCues": [
       {
         "id": "zoom-terminal-cmd",
         "srcStart": 3.0,
         "srcEnd": 7.5,
         "rect": { "x": 0.10, "y": 0.55, "w": 0.65, "h": 0.20 },
         "kind": "zoom+highlight",
         "zoomScale": 1.6,
         "highlightStyle": "spotlight",
         "color": "#FACC15",
         "easeSec": 0.35,
         "reason": "Highlight the CLI command being run"
       }
     ],
     "cuts": [
       { "srcStart": 0.0, "srcEnd": 1.2 }
     ]
   }
   EOF
   ```
   - `mode`: `"merge"` (default, updates matching IDs and appends new ones) or `"replace"` (replaces all manual focusCues/redactions/cuts).
   - `focusCues[].kind`: `"zoom"` | `"highlight"` | `"zoom+highlight"`.
   - `focusCues[].highlightStyle`: `"spotlight"` (dims outside + accent border) | `"box"` (accent border only).
   - `redactions[].style`: `"blur"` | `"pixelate"` | `"solid"`.
   - Use `removeFocusIds` / `removeRedactionIds` to remove specific cues during iteration.
   - All timestamps are in **source seconds** (recut-immune: `ossclip` projects them through `TimeMap` automatically).

4. **Visual Verification (Mandatory before final render)** — render deterministic FFmpeg preview PNGs at every cue midpoint (or specific `--at` timestamps):
   ```sh
   ossclip agent preview <workdir>
   ```
   Open and inspect every returned PNG:
   - Confirm credentials/PII are **100% covered** with safe padding (expand `rect` by `0.01–0.02` if any edge leaks).
   - Confirm spotlight/zoom frames the intended UI region cleanly without clipping important context.
   - If anything is off, refine via `ossclip agent plan <workdir> --stdin` (`mode: "merge"` with the same `id`) and re-run `ossclip agent preview`.

5. **Deterministic Render** — render the final MP4 with FFmpeg:
   ```sh
   ossclip agent render <workdir> --out <edited.mp4>
   ```
   - By default, `ossclip agent render` runs a fast, zero-whisper, zero-LLM deterministic FFmpeg render applying cuts, redactions (applied *before* zoom so zoomed regions stay blurred), spotlight/box highlights, and smooth eased zooms.
   - Pass `--captions` and/or `--cleanup standard` to run the full `ossclip produce` pipeline with captions and silence removal on top of your `overrides.json`.
   - The user can also fine-tune your edits visually anytime with `ossclip edit <workdir>`.

## Editorial Taste Rules

- **Be selective with zooms**: keep focus cues `1.5–8s` long, non-overlapping, and reserved for moments that genuinely benefit readability. Never zoom continuously.
- **Over-cover secrets**: pad credential/PII rectangles slightly (`+0.01` to `+0.02` on each side) and start `0.2s` early / end `0.2s` late so secrets never flash for a single frame during scroll or typing.
- **Redactions always come first**: `ossclip`'s FFmpeg graph applies redactions before highlights and zooms, guaranteeing blurred credentials stay blurred even inside zoomed crops.
