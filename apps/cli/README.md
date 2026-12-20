# clipyk

**A local-first CLI (`clipyk` / `ve`) and direct-manipulation web editor that turns a talking-head take or screen recording into a finished video.** It cuts silence and filler words, writes word-timed kinetic captions, frames on the measured face, plans 18 Zod-typed code-rendered graphic components, renders standalone 3D animated isometric diagrams and declarative `.motion` graphics with procedural SFX, and redacts exposed secrets and PII via OCR.

Transcription runs locally via `whisper.cpp` (with opt-in remote Whisper or Groq), and rendering runs locally via a fast native FFmpeg pipeline with Remotion Studio parity. Network calls happen only when you opt into LLM planning or self-hosted Postiz publishing.

- **Docs and demos:** [itsyasirkhandev.github.io/clipyk](https://itsyasirkhandev.github.io/clipyk/)
- **Live web editor:** [itsyasirkhandev.github.io/clipyk/editor.html](https://itsyasirkhandev.github.io/clipyk/editor.html)
- **Source:** [github.com/itsyasirkhandev/clipyk](https://github.com/itsyasirkhandev/clipyk)

![Before and after: raw take beside the clipyk produce output](https://raw.githubusercontent.com/itsyasirkhandev/clipyk/main/docs/site/assets/demo.gif)

![Animated 3D isometric technical architecture diagram rendered by ve diagram](https://raw.githubusercontent.com/itsyasirkhandev/clipyk/main/docs/site/assets/diagram-demo.gif)

![Native .motion DSL graphic with procedural SFX](https://raw.githubusercontent.com/itsyasirkhandev/clipyk/main/docs/site/assets/motion-demo.gif)

![Terminal output of clipyk produce](https://raw.githubusercontent.com/itsyasirkhandev/clipyk/main/docs/site/assets/render-example.png)

## Install

```sh
npm install -g clipyk
clipyk setup
clipyk doctor
```

Requires Node 22 or newer. `clipyk setup` installs `ffmpeg`, `whisper-cli`, and the `small.en` model into `~/.clipyk` without touching your `PATH`.

## Quick start

```sh
# Full pipeline: cut + captions + LLM-planned graphics + cover image
clipyk produce input.mp4 --produce --cover out.cover.jpg -o out.mp4

# Cut and captions only (fully offline, zero LLM calls)
clipyk produce input.mp4 --caption-theme founder -o out.mp4

# Extract the strongest ~60s highlight clip from a long recording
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

## Highlights

- **18 Zod-typed scene components:** `TitleCard`, `StatCard`, `RuleCard`, `StrikethroughReveal`, `BulletList`, `CodeCard`, `TerminalMock`, `KeyShortcut`, `TechBadge`, `ChatMock`, `IsometricDiagram`, `FlowDiagram`, `MetricChart`, `SplitCompare`, `ValidationChecklist`, `UploadProgress`, `ScreenshotFrame`, and `AnnotationSpotlight`.
- **Direct-manipulation web editor (`clipyk edit`):** canvas handles, multi-lane timeline, cut marker chips with 1-click restore and retake dismissal, SFX diamond lane, live color grading and `.cube` LUTs, word-level transcript editing, spatial frame-pinned feedback, Cover/YouTube/Postiz Publish panels, and standalone single-file HTML export.
- **Deterministic agent workflow (`ve` + `--no-llm`):** `ve sync` (GCC-PHAT audio sync), `ve audio` (denoise, EQ, de-ess, EBU R128 loudness), `ve transcribe --groq --json`, `ve schema`, `ve diagram`, `ve motion`, `ve iconify`, `ve screen-audit`, and `ve feedback`.
- **Captions and languages:** 5 caption themes (`default`, `founder`, `punch`, `boxed`, `minimal`), semantic phrase choreography (`--choreograph-captions`), timestamp-locked repairs/transliteration, and RTL support (Urdu, Arabic, Hebrew).

Full command reference: [docs/cli-commands.md](https://github.com/itsyasirkhandev/clipyk/blob/main/docs/cli-commands.md).

## Licensing

clipyk is **MIT**. Default rendering runs via native FFmpeg; optional Remotion Studio debugging (`clipyk studio`) uses Remotion under its own two-tier source-available license.
