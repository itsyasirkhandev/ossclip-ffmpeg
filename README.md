# <img src="./docs/site/assets/clipyk-logo.svg" alt="clipyk logo" width="32" height="32" align="absmiddle" /> clipyk

[![CI](https://github.com/itsyasirkhandev/clipyk/actions/workflows/ci.yml/badge.svg)](https://github.com/itsyasirkhandev/clipyk/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/clipyk)](https://www.npmjs.com/package/clipyk)
[![Docs](https://img.shields.io/badge/docs-itsyasirkhandev.github.io%2Fclipyk-8ab4f8)](https://itsyasirkhandev.github.io/clipyk/)
[![Live Web Editor](https://img.shields.io/badge/web%20editor-try%20live-FFE14D?labelColor=111116)](https://itsyasirkhandev.github.io/clipyk/editor.html)

![Before and after: 1-minute showcase comparing a raw talking-head take beside 12 clipyk scenes including behind-speaker RVM matting, official DeepSeek X post, benchmarks, IDE walkthrough, CVSS gauge, podium compare, feature matrix, CLI terminal, and real YouTube thumbnails](./docs/site/assets/demo.gif)

<p align="center"><em>1-minute Before vs. After — Left: raw talking-head take. Right: <code>clipyk produce</code> cycling through 12 native scenes (behind-speaker RVM alpha matting, official DeepSeek X post with animated highlight sweep, grouped-bar benchmarks, real YouTube video thumbnails, browser advisory, multi-tab IDE walkthrough, CVSS gauge, podium compare, feature matrix, and CLI terminal). Full 60s MP4: <a href="./docs/site/assets/demo.mp4"><code>docs/site/assets/demo.mp4</code></a>.</em></p>

A local-first CLI (`clipyk` / `ve`) and web editor that turns talking-head takes and screen recordings into finished videos. It cuts silence and filler words, builds word-timed kinetic captions, frames on the measured face, plans 26 Zod-typed scene components from the transcript, renders 3D isometric diagrams and `.motion` graphics with procedural SFX, and redacts exposed secrets and PII via OCR.

Transcription runs locally via `whisper.cpp` (or opt-in remote Whisper / Groq). Rendering runs locally without headless Chrome using FFmpeg, `takumi-js`, `@napi-rs/canvas`, `@chenglou/pretext`, and `@napi-rs/webcodecs`. Network calls happen only when you opt into LLM planning or self-hosted [Postiz](https://postiz.com) publishing. Defaults to `9:16` vertical, or `16:9` / `original` with `--aspect`.

> **Status: pre-1.0.** Docs and demos: [itsyasirkhandev.github.io/clipyk](https://itsyasirkhandev.github.io/clipyk/) · Live web editor: [itsyasirkhandev.github.io/clipyk/editor.html](https://itsyasirkhandev.github.io/clipyk/editor.html) · CLI reference: [`docs/cli-commands.md`](./docs/cli-commands.md) · Agent workflow: [`docs/agent-workflow.md`](./docs/agent-workflow.md).

## Product demos

### Engine showcase & benchmark (vs. Remotion & HyperFrames)

An 82.7-second narrated 1080p30 showcase walking through how `clipyk`'s browserless native renderer works (`@napi-rs/canvas`, `takumi-js`, `@chenglou/pretext`, `@napi-rs/webcodecs`, parallel worker splits), what types of videos it builds (talking-head auto-edits, developer data graphics, isometric 3D architecture stories, `.motion` overlays with 48 kHz SFX, and screen-recording OCR redaction), and our head-to-head benchmark:

![clipyk browserless graphics engine showcase cycling through stack constellation, code pipeline, parallel workers, talking-head edits, data graphics trio, isometric 3D architecture, motion/OCR redaction, and terminal install](./docs/site/assets/clipyk-engine-showcase.gif)

Full 1m 23s narrated 1080p30 MP4: [`docs/site/assets/clipyk-engine-showcase.mp4`](./docs/site/assets/clipyk-engine-showcase.mp4).

Same 10-second `1920×1080` `30 fps` (300-frame) animated chart benchmark on a 2 vCPU `x86_64` Linux VM (7.8 GiB RAM, no GPU, Bun `1.5.0`, FFmpeg `5.1.9`, shared `chrome-headless-shell` `158`):

| Engine                                                       | Cold Run | Warm Run  |   Warm FPS    |   vs. Remotion   | vs. HyperFrames  | Output Size |
| :----------------------------------------------------------- | :------: | :-------: | :-----------: | :--------------: | :--------------: | :---------: |
| **`clipyk` (`@napi-rs/canvas` + FFmpeg `libx264 veryfast`)** |  3.49s   | **3.15s** | **95.36 fps** | **5.34× faster** | **5.51× faster** |   518 KB    |
| **`clipyk` (`@napi-rs/canvas` + `@napi-rs/webcodecs`)**      |  5.51s   | **4.52s** | **66.42 fps** | **3.72× faster** | **3.84× faster** |   3.28 MB   |
| **Remotion** (`v4.0.551`, 2 workers)                         |  16.76s  |  16.80s   |   17.86 fps   |      1.00×       |   1.03× faster   |   1.50 MB   |
| **HyperFrames** (`v0.10.63`, 2 workers)                      |  28.24s  |  17.35s   |   17.29 fps   |      0.97×       |      1.00×       |   174 KB    |

### 1. Multi-layout developer data & motion graphics (`@napi-rs/canvas` + `takumi-js` + FFmpeg)

Author full narrated developer explainers and custom motion graphics with concept-native layouts: rank-swap slope charts, 4-axis capability radars, live token-streaming velocity races with arc gauges, 4-quadrant bubble matrices with cost waterfalls, confidence-interval lollipop plots, area collapse timelines, and animated traffic Sankey flows paired with code-native PR diff panels.

![Multi-layout dark-themed developer video graphics cycling through slope chart, radar, streaming velocity gauge, bubble matrix, lollipop plot, timeline, and traffic Sankey with PR diff](./docs/site/assets/frontier-ai-2026-demo.gif)

Full 3m 40s narrated 720p MP4: [`docs/site/assets/frontier-ai-2026-demo.mp4`](./docs/site/assets/frontier-ai-2026-demo.mp4). Follow [`.agents/skills/developer-video-graphics/SKILL.md`](./.agents/skills/developer-video-graphics/SKILL.md) for visual taste, color tokens, and layout diversity, and [`.agents/skills/custom-video-graphics/SKILL.md`](./.agents/skills/custom-video-graphics/SKILL.md) for the TypeScript renderer and FFmpeg pipe workflow.

### 2. Custom benchmark animations (`takumi-js` + `yoga-layout` + `@napi-rs/canvas` + `@napi-rs/webcodecs`)

When a beat needs a layout outside the 18 built-in scenes, author a TypeScript frame renderer using `takumi-js` (declarative JSX/Tailwind layout with Twemoji), `yoga-layout`, `@napi-rs/canvas`, `@chenglou/pretext` (rich inline kinetic typography), and in-process `@napi-rs/webcodecs` MP4 encoding or raw RGBA piping to FFmpeg. This 12-second 1080p clip at 30 fps moves from an eight-row benchmark table to the Harvey Legal Agent Benchmark-AA v1.1 bar chart, loads official model SVG icons, counts each bar up, and draws the `2.4x` multiplier bracket.

![Benchmark table transitioning into a horizontal bar chart with a 2.4x multiplier bracket](./docs/site/assets/benchmark-demo.gif)

Full 1080p MP4: [`docs/site/assets/benchmark-demo.mp4`](./docs/site/assets/benchmark-demo.mp4).

### 3. Transparent CLI pipeline (`clipyk produce`)

Every pipeline stage prints measured values, cut reasons, and render progress, and writes a permanent `report.txt` beside the output:

![Terminal output of clipyk produce showing transcription, silence thresholds, face detection, cut report, and render progress](./docs/site/assets/render-example.png)

## Web editor (`clipyk edit` and standalone HTML)

Launch the local web editor over any produced work directory, or open the preloaded live build directly on GitHub Pages:

**[Launch the live standalone web editor](https://itsyasirkhandev.github.io/clipyk/editor.html)** (bundled via `bun run build:standalone`; also opens local videos and workdirs straight from disk with zero server).

```sh
clipyk edit "<work directory>"                           # opens http://127.0.0.1:5174
clipyk edit                                              # bare: pick from recent runs or browse
bun run build:standalone --workdir "<dir>" -o editor.html # pack a single-file offline HTML editor
```

What you can do inside the editor:

- **Direct manipulation canvas:** click to select, drag to move, resize with corner handles, pan video framing, and zoom the preview 25% to 800% (`⌘+scroll`) without altering layout geometry.
- **Multi-lane timeline and marker chips:** every silence, pause, filler, and retake cut appears as a labeled chip above the ruler. Click a chip to restore it as a `KEPT` block, or right-click to dismiss a false retake across future re-produces. Split any take or scene at the playhead (`⌘B`) and soft-delete with one-click Restore.
- **Transcript drawer with timestamp lock:** search the full transcript, click any word to seek, double-click to retype in place (1:1 timing preserved), or delete words directly from the timeline.
- **SFX diamond lane and per-take audio:** drag sound effects to retime, swap sounds from the bundled or custom pack, audition with **Hear it**, adjust per-placement gain, and tune per-take volume from `0%` to `400%`.
- **Live color grading and `.cube` LUTs:** preview parametric presets (`talking-head`, `teal-orange`, `filmic-fade`, `cwa`, `punchy`, `mono`) with exposure, temperature, saturation, and contrast sliders, or apply a `.cube` LUT from `~/.clipyk/luts`.
- **Spatial frame-pinned feedback:** pin review notes directly on any frame or element to save an annotated PNG (`feedback/<id>.png`), then inspect or resolve via `ve feedback list` and `ve feedback resolve`.
- **Cover, YouTube, Publish, and Library panels:** retype cover headlines or pick a frame from the playhead in seconds, review YouTube SEO packs and AI thumbnails, search Iconify logos and recolor SVGs in the Overlay Library, and schedule Postiz posts with checkboxes.
- **Background chunk render and fast export:** trigger renders directly from the top bar with live progress, token/cost logs, and native FFmpeg 1:1 parity for cuts, LUTs, SFX, and screen-focus overrides.
- **Word-anchored `overrides.json`:** edits live in `<workdir>/overrides.json`, which the producer never overwrites. Re-running `clipyk produce` keeps your edits anchored to the words they were made against.

## Install

Works on macOS, Linux, and Windows (plain PowerShell, no WSL, no admin rights). Requires Node 22 or newer from [nodejs.org](https://nodejs.org).

```sh
npm install -g clipyk
clipyk setup
```

`clipyk setup` installs into `~/.clipyk`: a static [ffmpeg](https://ffmpeg.org) build, prebuilt [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (`whisper-cli`), and the `small.en` transcription model (~466 MB). It shows sizes before downloading, verifies checksums, skips binaries already on your `PATH`, and records paths in `~/.clipyk/config.json`. Uninstall with `npm rm -g clipyk` and deleting `~/.clipyk`.

Setup also detects a logged-in [Google Antigravity](https://antigravity.google) (`agy`) or [Claude Code](https://claude.com/claude-code) CLI for `--produce`, or stores a `GEMINI_API_KEY` or `ANTHROPIC_API_KEY`. Cuts and captions run fully offline without any LLM key. Run `clipyk doctor` at any time to verify every prerequisite.

### Use with AI coding agents (global skills)

Install the 4 creator-facing skills (`produce-video`, `custom-video-graphics`, `developer-video-graphics`, `isometric-story-diagram`) globally so Claude Code, Codex, Gemini CLI, Cursor, Windsurf, OpenCode, or Antigravity know how to drive `clipyk` (`ve`), run feedback loops, and design unique graphics from any folder:

```sh
# Built-in interactive installer (works offline from the npm package)
clipyk skills

# Or install via skills.sh (skips maintainer-only verify-clipyk)
npx skills add itsyasirkhandev/clipyk -g \
  --skill produce-video \
  --skill custom-video-graphics \
  --skill developer-video-graphics \
  --skill isometric-story-diagram
```

Skills are stored once in `~/.agents/skills/` (with a `.clipyk-skills.json` version manifest) and symlinked into agent-specific folders such as `~/.claude/skills/`. Pass `--copy` to write independent copies instead. After upgrading `clipyk`, run `clipyk skills --check` or `clipyk skills -y` to update in place (or `npx skills update -g` if installed via `skills.sh`).

## Quick start

```sh
# Full pipeline: cut + captions + LLM-planned graphics + cover image
clipyk produce input.mp4 --produce --cover out.cover.jpg -o out.mp4

# Cut and captions only (no LLM, no network)
clipyk produce input.mp4 --caption-theme founder -o out.mp4

# Review cuts and graphics in the web editor before rendering
clipyk produce input.mp4 --produce --review

# Long-form take in, strongest ~60s highlight clip out
clipyk produce podcast.mp4 --produce --clip 60 -o clip.mp4

# Screen recording: 16:9 contain fit + Screen Taste Director + secret/PII redaction
clipyk produce demo.mp4 --aspect 16:9 --source-fit contain \
  --screen-taste --redact --redact-pii --no-jump-cuts -o demo-out.mp4

# Export planned cuts to Premiere Pro, DaVinci Resolve, Final Cut Pro, or raw cut MP4
clipyk analyze input.mp4 --format premiere-xml
clipyk analyze input.mp4 --format premiere-project
clipyk analyze input.mp4 --format resolve-edl
clipyk analyze input.mp4 --format cut-clip
clipyk analyze input.mp4                                 # Final Cut Pro (.fcpxml)
```

Not sure which flags to pick? Run bare `clipyk` (or `clipyk <video-or-folder>`) to open the interactive menu and produce wizard. Every choice prints the exact equivalent command before running.

## Core capabilities

- **Published npm packages (`@clipyk-cli/*`):** install `@clipyk-cli/core`, `@clipyk-cli/renderer`, and `@clipyk-cli/scenes` directly from npm (workspace packages in this repo use `@clipyk/*`).
- **Browserless native renderer (`@clipyk-cli/renderer`):** compose custom scenes with `takumi-js` (Rust JSX/Tailwind with Twemoji), `@napi-rs/canvas`, `@chenglou/pretext` inline kinetic typography, spring physics and 2D camera orchestration, mesh gradients, audio intelligence, `@napi-rs/webcodecs` MP4 encoding, parallel workers, and FFmpeg post-processing (bloom, LUTs, grain, vignette, chromatic aberration).
- **18 Zod-typed scene components** ([`packages/core/src/scene-registry.ts`](./packages/core/src/scene-registry.ts)): `TitleCard`, `StatCard`, `RuleCard`, `StrikethroughReveal`, `BulletList`, `CodeCard`, `TerminalMock`, `KeyShortcut`, `TechBadge`, `ChatMock`, `IsometricDiagram`, `FlowDiagram`, `MetricChart`, `SplitCompare`, `ValidationChecklist`, `UploadProgress`, `ScreenshotFrame`, and `AnnotationSpotlight`. Every component validates its props before rendering and fits inside platform-safe bounds.
- **Screen Taste Director and `ve screen-audit`:** pass `--screen-taste` (optionally with `--instructions GUIDE.md`) to plan screen-recording zooms, click spotlights, and contextual blur. Verify focus regions stay stationary from START to END with `ve screen-audit`.
- **OCR secret and PII redaction:** `--redact` and `--redact-pii` scan frames with OCR to blur, pixelate, or mask exposed API keys, tokens, emails, IPs, credit cards, and custom literals/regexes (`--redact-text`, `--redact-pattern`, `--redact-style blur|pixelate|solid`).
- **Timestamp-locked transcripts, 5 caption themes, and RTL:** transcript repairs and transliterations (such as Urdu to Roman Urdu) anchor to an immutable `transcript.asr.json` baseline with drift detection. Includes 5 caption themes (`default`, `founder`, `punch`, `boxed`, `minimal`), semantic phrase choreography (`--choreograph-captions`), and right-to-left captions for Urdu, Arabic, and Hebrew.
- **Audio sync, mastering, and roundtrip utilities:** align external mic audio to scratch video with `ve sync` (GCC-PHAT cross-correlation), master speech with `ve audio --preset clean|studio` (denoise, EQ, de-ess, EBU R128 loudness), or split/mux for external enhancers with `clipyk separate` and `clipyk combine`.
- **Highlight clipping and blooper markers:** `--clip <seconds>` picks the single strongest sentence-snapped window from a long take. `--blooper-marker <word>` cuts flubbed takes whenever you say the trigger word on camera and automatically collapses consecutive retakes.
- **Local or remote Whisper transcription:** local `whisper.cpp` by default (`base.en`, `small.en`, `medium.en`, or any GGML model in `~/.clipyk/models` with `--whisper-language`). Point `CLIPYK_WHISPER_URL` at Groq or a self-hosted OpenAI-compatible server for weak CPUs, or run `ve transcribe <input> --groq --json` with auto-chunking over 24 MB.
- **YouTube pack, AI thumbnails, and self-hosted Postiz publishing:** `--youtube` writes SEO titles, description, hashtags, and tags (`<out>.youtube.md`) plus an AI thumbnail (`<out>.thumbnail.png`, using `--portrait` and `GEMINI_API_KEY`). `clipyk publish` builds fitted `<=1080p` delivery encodes, checks platform duration/size caps, defaults YouTube to `private`, and posts or schedules through your own Postiz instance.

## CLI command overview

Full flag tables live in [`docs/cli-commands.md`](./docs/cli-commands.md).

| Command                                                        | What it does                                                                                                                                                                             |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clipyk produce [input]`                                       | Full pipeline: transcribe, repair, analyze, cut, captions, graphics/SFX/screen-focus/redaction, and render (accepts a single video or a folder of clips sorted by `--sort name\|mtime`). |
| `clipyk edit [workdir]`                                        | Launch the local direct-manipulation web editor (bare `edit` opens a project picker).                                                                                                    |
| `clipyk transcribe <input>`                                    | Stop after transcript and cut report (supports `--groq` and `--json`).                                                                                                                   |
| `clipyk analyze <input>`                                       | Export planned cuts as NLE markers or clips (`fcpxml`, `resolve-edl`, `premiere-xml`, `premiere-project`, `cut-clip`), no LLM and no render.                                             |
| `clipyk separate` / `combine`                                  | Split video and audio for external mastering (`separate`) and mux enhanced audio back (`combine`).                                                                                       |
| `clipyk cover [workdir]`                                       | Regenerate the cover JPEG headline (`--text`) or frame (`--at`, `--from final\|source`) in seconds without re-rendering the video.                                                       |
| `clipyk publish [workdir]`                                     | Push or schedule finished renders to social accounts via self-hosted Postiz (`--dry-run`, `--at`, `--platforms`, `--youtube-privacy`).                                                   |
| `clipyk setup` / `doctor` / `telemetry`                        | One-command toolchain install, environment health check, and anonymous telemetry controls.                                                                                               |
| `clipyk skills [--check\|-y\|--list]`                          | Install, check, or update the 4 bundled creator skills globally for coding agents (`~/.agents/skills` and symlinks to Claude Code, Cursor, Windsurf).                                    |
| `ve sync` / `ve audio`                                         | GCC-PHAT external audio sync and deterministic speech mastering (`clean` / `studio`).                                                                                                    |
| `ve diagram <spec.json>`                                       | Render a dark-mode animated 3D isometric technical diagram MP4 and preview PNG.                                                                                                          |
| `ve motion check\|still\|sheet\|sound\|render`                 | Declarative `.motion` DSL validator, contact sheet generator, procedural WAV SFX synthesizer, and MP4 / transparent ProRes 4444 renderer.                                                |
| `ve schema` / `ve iconify` / `ve screen-audit` / `ve feedback` | Deterministic `--no-llm` agent workflow commands (JSON schemas, Iconify SVG fetch, screen-focus verification, and editor feedback resolution).                                           |

## Configuration and telemetry

Optional defaults live in `~/.clipyk/config.json` (CLI flags always override for a single run). Provider keys stay environment-only, loaded in precedence order: real shell environment, `$CLIPYK_ENV_FILE`, nearest `.env`, and `~/.clipyk/.env`.

```json
{
  "model": "small.en",
  "speaker": "Your Name",
  "captionTheme": "founder",
  "audioEnhance": "studio",
  "colorGrade": { "preset": "talking-head" },
  "postizUrl": "https://postiz.example.com"
}
```

**Telemetry:** clipyk collects anonymous command counts and bucketed durations (`<1m`, `1-5m`, `5-15m`, `>15m`) so maintenance focuses on real usage. Footage, transcripts, file names, paths, prompts, `--intent` text, and keys are never sent and are blocked by a guard pinned in the test suite. Disable via `clipyk telemetry off`, `CLIPYK_TELEMETRY=0`, or `DO_NOT_TRACK=1`.

## Working from a clone

```sh
bun install
bun run build                  # builds apps/editor (required once before `clipyk edit`)
bun run clipyk produce input.mp4 --produce -o out.mp4

bun run test                   # bun test suite
bun run typecheck              # TypeScript checks
bun run check:fallow:audit     # dead code, duplication, and complexity audit
bun run check:react:changed    # React Doctor check on changed files
bun run build:standalone       # pack standalone offline web editor HTML
bun run release:dry-run        # verify @clipyk-cli/* rewrites, editor-dist/, and skills/
```

```text
packages/core      pipeline: schema, ingest, transcribe, analyze, cutlist, timemap,
                   captions, framing, OCR/redaction, motion DSL, LLM producer
packages/scenes    React components shared by editor preview and render
packages/renderer  native FFmpeg, Takumi (Rust JSX/Tailwind), Skia Canvas, Pretext, WebCodecs MP4, .motion, 3D isometric, and post-FX engines
apps/cli           the clipyk / ve CLI (published to npm as `clipyk`)
apps/editor        direct-manipulation web editor (`clipyk edit` and standalone HTML)
```

## Licensing

clipyk's own code is **MIT** (see [LICENSE](./LICENSE)).

Rendering runs natively via MIT/Apache-2.0 libraries (FFmpeg pipeline, `takumi-js`, `@napi-rs/canvas`, `@napi-rs/webcodecs`, `@chenglou/pretext`, and `yoga-layout`). Static FFmpeg binaries downloaded on request by `clipyk setup` ([BtbN](https://github.com/BtbN/FFmpeg-Builds)) are GPL and are not bundled in the MIT npm package. The browser preview inside `apps/editor` currently embeds `@remotion/player` under [Remotion's two-tier license](https://www.remotion.dev/license).
