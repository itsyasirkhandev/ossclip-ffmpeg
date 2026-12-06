# Agent-Directed Video Editing Workflow (Antigravity + ossclip)

Instead of relying on lossy OCR-only passes, you can hand an **entire video** directly to a video-capable agent like **Google Antigravity** and let it act as the video director while `ossclip` executes every edit deterministically in FFmpeg.

## How It Works

1. **Antigravity watches the entire video** natively — understanding UI controls, code, terminal output, mouse motion, charts, spoken concepts, and sensitive credentials on screen.
2. **Antigravity calls `ossclip`'s deterministic agent tools** (`ossclip agent ...`), which return compact, token-efficient JSON on stdout with zero interactive prompts and zero extra LLM calls:
   - `ossclip agent inspect <video>` — probes metadata (`width`, `height`, `fps`, `duration`, `hasAudio`) and initializes a workdir + `agent-session.json`.
   - `ossclip agent catalog [--section <...>] [--template <Name>]` — progressive-disclosure lookup of built-in scene templates, custom graphic formats, caption themes, color grades, frame styles, and CLI tools (without bloating context).
   - `ossclip agent transcribe <workdir> [--words --from S --to E]` — runs/reads whisper transcription in compact phrase segments by default, or word-level timestamps only for a requested window.
   - `ossclip agent frames <workdir> --at 4.2,12.5 --grid` — extracts keyframes with an optional normalized `0.0..1.0` coordinate grid (cyan centerlines at `0.5`) so the agent can confirm exact pixel boxes.
   - `ossclip agent plan <workdir> --stdin` (or `--file plan.json`) — validates an `AgentEditPlan` with Zod and writes source-anchored `focusCues` (zoom/spotlight/box), `redactions` (blur/pixelate/solid), `scenes` (built-in animated text cards), `graphics` (custom SVG/PNG/GIF/WebM/MP4 explainer graphics & animations), `cuts`, `captionEdits`, `hideCaptionWords`, `captionTheme`, `colorGrade`, `frameStyle`, and `theme` directly into `overrides.json`.
   - `ossclip agent preview <workdir>` — renders 1-frame FFmpeg verification PNGs with redactions + highlights + zooms + custom graphics applied so the agent can visually verify every edit before rendering.
   - `ossclip agent render <workdir> --out edited.mp4 [--captions --cleanup standard]` — deterministically encodes the final video in FFmpeg (redactions applied *before* zoom so blurred secrets stay redacted when zoomed in).

## Custom Explainer Graphics & Animations

For explainer videos, Antigravity can combine:
- **Built-in animated text cards** (`TitleCard`, `StatCard`, `RuleCard`, `StrikethroughReveal`, `BulletList`, `FlowDiagram`, `ChatMock`, `TerminalMock`) via `plan.scenes`.
- **Custom diagrams & motion graphics** — Antigravity generates a custom `.svg` diagram, `.png` visual, animated `.gif`, or `.webm`/`.mov`/`.mp4` animation clip and places it via `plan.graphics`. `ossclip` automatically rasterizes SVGs at 300 DPI and composites graphics/animations with alpha transparency, smooth fade-in/out, and slide-in motion.

## Interoperability with the Web Editor & Full CLI Toolbelt

Because `ossclip agent plan` writes standard source-anchored entries into `<workdir>/overrides.json`:
- Run `ossclip edit <workdir>` at any time to visually inspect or tweak the agent's edits in the browser.
- Use `ossclip cover`, `ossclip separate`/`combine`, and `ossclip analyze` alongside `ossclip agent` for thumbnails, external audio enhancement, or NLE marker exports.
