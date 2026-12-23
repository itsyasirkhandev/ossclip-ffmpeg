# clipyk

A local-first CLI (`clipyk` / `ve`) and web editor that turns a talking-head take or screen recording into a finished video. It cuts silence and filler words, writes word-timed kinetic captions, frames on the measured face, plans 18 Zod-typed code-rendered graphic components, renders 3D animated isometric diagrams and `.motion` graphics with procedural SFX, and redacts exposed secrets and PII with OCR.

Transcription runs locally via `whisper.cpp` (or opt-in remote Whisper / Groq). Rendering runs locally via a browserless native pipeline (`FFmpeg`, `takumi-js`, `@napi-rs/canvas`, `@chenglou/pretext`, and `@napi-rs/webcodecs`). Network calls happen only if you opt into LLM planning or self-hosted Postiz publishing.

- **Docs and demos:** [itsyasirkhandev.github.io/clipyk](https://itsyasirkhandev.github.io/clipyk/)
- **Live web editor:** [itsyasirkhandev.github.io/clipyk/editor.html](https://itsyasirkhandev.github.io/clipyk/editor.html)
- **Source:** [github.com/itsyasirkhandev/clipyk](https://github.com/itsyasirkhandev/clipyk)

![Before and after: raw take beside the clipyk produce output](https://raw.githubusercontent.com/itsyasirkhandev/clipyk/main/docs/site/assets/demo.gif)

![clipyk browserless graphics engine showcase](https://raw.githubusercontent.com/itsyasirkhandev/clipyk/main/docs/site/assets/clipyk-engine-showcase.gif)

## Install

Requires Node 22 or newer.

```sh
npm install -g clipyk
clipyk setup
clipyk doctor
```

`clipyk setup` installs `ffmpeg`, `whisper-cli`, and the `small.en` model (~466 MB) into `~/.clipyk`, verifies checksums, and skips binaries already on your `PATH`.

## Use with AI coding agents

Install the 4 creator-facing skills (`produce-video`, `custom-video-graphics`, `developer-video-graphics`, `isometric-story-diagram`) globally so Claude Code, Codex, Gemini CLI, Cursor, Windsurf, OpenCode, or Antigravity can drive `clipyk` (`ve`), run feedback loops, and design unique graphics from any directory:

```sh
# Built-in interactive installer (works offline from this npm package)
clipyk skills

# Check or update skills after upgrading clipyk
clipyk skills --check
clipyk skills -y

# Or install via skills.sh (explicitly skips maintainer-only verify-clipyk)
npx skills add itsyasirkhandev/clipyk -g \
  --skill produce-video \
  --skill custom-video-graphics \
  --skill developer-video-graphics \
  --skill isometric-story-diagram
```

Skills live once in `~/.agents/skills/` (tracked in `.clipyk-skills.json`) and symlink into agent folders such as `~/.claude/skills/`. Pass `--copy` for independent copies instead.

## Quick start

```sh
# Full pipeline: cut + captions + LLM-planned graphics + cover image
clipyk produce input.mp4 --produce --cover out.cover.jpg -o out.mp4

# Cut and captions only (offline, no LLM calls)
clipyk produce input.mp4 --caption-theme founder -o out.mp4

# Pull the strongest ~60s highlight clip from a long take
clipyk produce podcast.mp4 --produce --clip 60 -o clip.mp4

# Screen recording with Screen Taste Director and OCR secret/PII redaction
clipyk produce demo.mp4 --aspect 16:9 --source-fit contain \
  --screen-taste --redact --redact-pii --no-jump-cuts -o demo-out.mp4

# Open the direct-manipulation web editor
clipyk edit

# Render a 3D isometric diagram or native .motion graphic
ve diagram diagram.json -o diagram.mp4
ve motion render intro.motion --alpha -o intro.mov

# Export planned cuts to Premiere Pro, DaVinci Resolve, Final Cut Pro, or raw cut MP4
clipyk analyze input.mp4 --format premiere-xml
clipyk analyze input.mp4 --format premiere-project
clipyk analyze input.mp4 --format resolve-edl
clipyk analyze input.mp4 --format cut-clip
clipyk analyze input.mp4
```

![Animated 3D isometric architecture diagram rendered by ve diagram](https://raw.githubusercontent.com/itsyasirkhandev/clipyk/main/docs/site/assets/diagram-demo.gif)

![Native .motion DSL graphic with procedural SFX](https://raw.githubusercontent.com/itsyasirkhandev/clipyk/main/docs/site/assets/motion-demo.gif)

## What you get

- **18 Zod-typed scene components:** `TitleCard`, `StatCard`, `RuleCard`, `StrikethroughReveal`, `BulletList`, `CodeCard`, `TerminalMock`, `KeyShortcut`, `TechBadge`, `ChatMock`, `IsometricDiagram`, `FlowDiagram`, `MetricChart`, `SplitCompare`, `ValidationChecklist`, `UploadProgress`, `ScreenshotFrame`, and `AnnotationSpotlight`.
- **Direct-manipulation web editor (`clipyk edit`):** canvas handles, multi-lane timeline, cut marker chips with restore and retake dismissal, SFX diamond lane, live color grading and `.cube` LUTs, timestamp-locked transcript editing, spatial frame-pinned feedback, Cover/YouTube/Postiz panels, and standalone HTML export.
- **Deterministic agent utilities (`ve`):** `ve skills`, `ve sync` (GCC-PHAT audio sync), `ve audio` (denoise, EQ, de-ess, EBU R128 loudness), `ve transcribe --groq --json`, `ve memory`, `ve schema`, `ve diagram`, `ve motion`, `ve iconify`, `ve screen-audit`, and `ve feedback`.
- **Captions and languages:** 5 themes (`default`, `founder`, `punch`, `boxed`, `minimal`), semantic phrase choreography (`--choreograph-captions`), timestamp-locked repairs, and RTL support (Urdu, Arabic, Hebrew).

Full command reference: [docs/cli-commands.md](https://github.com/itsyasirkhandev/clipyk/blob/main/docs/cli-commands.md).

## Related packages

- [`@clipyk-cli/core`](https://www.npmjs.com/package/@clipyk-cli/core)
- [`@clipyk-cli/scenes`](https://www.npmjs.com/package/@clipyk-cli/scenes)
- [`@clipyk-cli/renderer`](https://www.npmjs.com/package/@clipyk-cli/renderer)

## License

MIT. Default rendering runs via native FFmpeg and `@napi-rs/canvas`; optional Remotion Studio debugging (`clipyk studio`) uses Remotion under its own two-tier license.
