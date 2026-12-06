# Agent-Directed Video Editing Workflow (Antigravity + ossclip)

Instead of relying on lossy OCR-only passes, you can hand an **entire video** directly to a video-capable agent like **Google Antigravity** and let it act as the video director while `ossclip` executes every edit deterministically in FFmpeg.

## How It Works

1. **Antigravity watches the entire video** natively — understanding UI controls, code, terminal output, mouse motion, charts, and sensitive credentials on screen.
2. **Antigravity calls `ossclip`'s deterministic agent tools** (`ossclip agent ...`), which speak pure JSON on stdout and require zero interactive prompts and zero extra LLM calls:
   - `ossclip agent inspect <video>` — probes metadata (`width`, `height`, `fps`, `duration`, `hasAudio`) and initializes a workdir + `agent-session.json`.
   - `ossclip agent frames <workdir> --at 4.2,12.5 --grid` — extracts keyframes with an optional normalized `0.0..1.0` coordinate grid (cyan centerlines at `0.5`) so the agent can confirm exact pixel boxes.
   - `ossclip agent plan <workdir> --stdin` (or `--file plan.json`) — validates an `AgentEditPlan` with Zod and writes source-anchored `focusCues` (zoom/spotlight/box), `redactions` (blur/pixelate/solid), and `cuts` directly into `overrides.json`.
   - `ossclip agent preview <workdir>` — renders 1-frame FFmpeg verification PNGs using the exact same redaction + highlight + zoom filtergraph as the final encode so the agent can visually verify every blur and zoom before rendering.
   - `ossclip agent render <workdir> --out edited.mp4` — deterministically encodes the final video in FFmpeg (redactions applied *before* zoom so blurred secrets stay redacted when zoomed in).

## Quick Example

Give Antigravity the video and tell it what you want (with `.agents/skills/ossclip-video-editor/SKILL.md` loaded):

> "Watch `demo.mp4` and edit it with ossclip: blur any API keys or personal emails, zoom and spotlight the terminal commands and key UI clicks, cut the dead air at the start, preview the frames to verify, and render `demo-edited.mp4`."

Under the hood, Antigravity runs:

```sh
ossclip agent inspect demo.mp4
ossclip agent frames demo.mp4 --at 3.5,11.0 --grid
ossclip agent plan demo.mp4 --stdin < plan.json
ossclip agent preview demo.mp4
ossclip agent render demo.mp4 --out demo-edited.mp4
```

## Interoperability with the Web Editor & Full Pipeline

Because `ossclip agent plan` writes standard source-anchored entries into `<workdir>/overrides.json`:
- Run `ossclip edit <workdir>` at any time to visually inspect or tweak the agent's edits in the browser.
- Run `ossclip agent render <workdir> --captions --cleanup standard` to layer whisper captions and automatic silence cleanup on top of the agent's highlights, zooms, and redactions.
