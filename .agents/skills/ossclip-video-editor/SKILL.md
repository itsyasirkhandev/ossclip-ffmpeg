---
name: ossclip-video-editor
description: Direct full video editing (cuts, captions, highlights, zooms, credential blurs, built-in text graphics, and custom SVG/PNG/GIF/video animations) using Antigravity's native video understanding paired with ossclip's deterministic FFmpeg CLI tools. Use whenever a user asks to edit, highlight, zoom, redact, or add explainer graphics/animations to a video.
---

# ossclip Video Editor (Agent-Directed)

You are the **director**. Watch the video natively to decide creative edits, and delegate every deterministic video/audio operation to `ossclip`. Never hand-write raw FFmpeg filtergraphs when `ossclip` does it deterministically.

## Context Discipline (Keep Your Context Lean)

- Do **not** dump full catalogs or whole word-level transcripts into context.
- Query `ossclip agent catalog` **on demand** only for the section or single template you need:
  - `ossclip agent catalog` (tiny index of sections & template names)
  - `ossclip agent catalog --template TitleCard` (exact props for one template)
  - `ossclip agent catalog --section <scenes|graphics|captions|grades|frames|focus|cli>`
- For transcripts, call `ossclip agent transcribe <workdir>` (returns compact phrase segments). Only pass `--words --from <S> --to <E>` for the narrow window where you need word-level caption fixes.

## Core 5-Step Loop

1. **Inspect** — probe metadata & initialize `workdir`:
   ```sh
   ossclip agent inspect <video.mp4>
   ```
   Pass the returned `workdir` to all subsequent commands.

2. **Gather Only What You Need**:
   - **Coordinates**: `ossclip agent frames <workdir> --at 4.2,12.5 --grid` (0.1-step grid, cyan center at 0.5) to confirm normalized `[x, y, w, h]` (`0..1`) rects.
   - **Speech/Captions**: `ossclip agent transcribe <workdir>` for compact timed segments.
   - **Custom Explainer Graphics & Animations**: For concepts that built-in templates (`TitleCard`, `StatCard`, `RuleCard`, `StrikethroughReveal`, `BulletList`, `FlowDiagram`, `ChatMock`, `TerminalMock`) don't cover, generate a crisp `.svg` diagram, `.png` visual, animated `.gif`, or transparent `.webm`/`.mov` animation inside `<workdir>/custom-assets/` and attach it via `plan.graphics`. `ossclip` rasterizes SVGs at 300 DPI and adds smooth alpha fade + slide-in animation automatically.

3. **Apply Plan** — pipe validated JSON into `overrides.json`:
   ```sh
   ossclip agent plan <workdir> --stdin
   ```
   Supported keys: `mode` (`"merge"|"replace"`), `focusCues` (`zoom|highlight|zoom+highlight`), `redactions` (`blur|pixelate|solid`), `scenes` (built-in templates), `graphics` (custom SVG/PNG/GIF/video overlays), `cuts`, `captionEdits`, `hideCaptionWords`, `captionTheme`, `captionsHidden`, `colorGrade`, `frameStyle`, `theme`, and `removeFocusIds`/`removeRedactionIds`/`removeSceneIds`/`removeGraphicIds`.

4. **Visual QA (Required before render)** — verify blurs, zooms, and custom graphics:
   ```sh
   ossclip agent preview <workdir>
   ```
   Inspect the returned PNGs. Pad secret blurs (`+0.01–0.02`, `±0.2s`) so nothing leaks, then re-plan if needed.

5. **Render Deterministically**:
   ```sh
   ossclip agent render <workdir> --out <edited.mp4> [--captions] [--cleanup standard]
   ```
   - Without `--captions`/scenes/grades, runs a fast zero-whisper FFmpeg render (redactions applied *before* zoom).
   - With `--captions`, `--cleanup`, `scenes`, `colorGrade`, or `frameStyle`, runs the full deterministic `produce` pipeline on the same `overrides.json`.

## Full `ossclip` Deterministic Toolbelt

| Command | When to use |
|---|---|
| `ossclip agent inspect\|transcribe\|frames\|catalog\|plan\|preview\|render` | Main end-to-end editing loop |
| `ossclip cover [workdir] --text "<headline>" --at <sec>` | Generate/update a cover thumbnail without re-rendering video |
| `ossclip separate <video>` / `ossclip combine <video> <audio>` | Split or remux audio for external voice enhancement |
| `ossclip analyze <video> --format fcpxml\|premiere-project\|resolve-edl\|cut-clip` | Export deterministic cut markers or a cut clip to an external NLE |
| `ossclip edit [workdir]` | Let the user visually tweak your `overrides.json` in the browser |
