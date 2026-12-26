# clipyk CLI Command Reference

Complete reference for the `clipyk` (alias `ve`) CLI (`v0.1.37`), written for AI agents and automation workflows that edit, render, export, and publish videos from the command line.

All commands can be run as `clipyk <command> ...` (when installed globally) or from the repo root via `pnpm --filter clipyk clipyk <command> ...`.

---

## Quick Command Matrix

| Command                          | Purpose                                                                                                                                                              | Non-Interactive Safe?                       |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------ |
| `clipyk [path]`                  | Root entry point. With `[path]` on a non-TTY, runs `produce <path>`. On a TTY, opens the interactive menu or produce wizard.                                         | Yes (when `[path]` is given)                |
| `clipyk produce [input]`         | Full pipeline: transcribe, analyze, cut silences/fillers/retakes, generate captions/graphics, and render final video.                                                | Yes (pass `<input>` and `--no-open-editor`) |
| `clipyk transcribe <input>`      | Run pipeline up to transcript and cut report only (no render, no mezzanine).                                                                                         | Yes                                         |
| `clipyk analyze <input>`         | Alias: `analyse`. Export planned cuts as NLE markers or a raw cut clip (`fcpxml`, `resolve-edl`, `premiere-xml`, `premiere-project`, `cut-clip`). No render, no LLM. | Yes                                         |
| `clipyk separate [video]`        | Split a video into a silent video track and a standalone audio file for external audio enhancement.                                                                  | Yes (pass `<video>`)                        |
| `clipyk combine [video] [audio]` | Mux a silent video with an enhanced audio track into a combined video.                                                                                               | Yes (pass both `<video>` and `<audio>`)     |
| `clipyk edit [workdir]`          | Launch the local web editor UI for a produced workdir (or project picker if omitted).                                                                                | Starts long-running HTTP server             |
| `clipyk cover [workdir]`         | Regenerate a workdir's cover JPEG (new headline and/or new frame) in seconds without re-rendering the video.                                                         | Yes                                         |
| `clipyk publish [workdir]`       | Publish or schedule the finished render to social accounts via a self-hosted Postiz instance.                                                                        | Yes (pass `-y` and `--accounts` or `--all`) |
| `clipyk studio <renderProps>`    | Deprecated: Remotion Studio was removed from `@clipyk/renderer`; prints guidance to run `clipyk edit <workdir>` instead.                                             | Yes (exits with code 1)                     |
| `clipyk setup`                   | Install ffmpeg, whisper.cpp, and a transcription model into `~/.clipyk`.                                                                                             | Yes (pass `-y` and optionally `--skip-llm`) |
| `clipyk doctor`                  | Check all prerequisites (ffmpeg, whisper, models, LLM providers, editor build) and exit `1` if any check fails.                                                      | Yes                                         |
| `clipyk telemetry [action]`      | Show or change anonymous usage telemetry (`on`, `off`, `status`).                                                                                                    | Yes                                         |

---

## Rules for AI Agents Driving the CLI

1. **Always pass explicit file/folder paths.** Omitting `[input]`, `[video]`, or `[audio]` triggers interactive TTY wizards or errors in non-interactive shells.
2. **Pass `--no-open-editor` on `produce` runs.** Prevents the CLI from opening a browser or prompting to launch the editor when the render finishes.
3. **Strict enum validation.** Flags like `--cleanup`, `--resolution`, `--aspect`, `--caption-theme`, `--sfx-level`, `--audio-enhance`, `--redact-style`, `--llm`, and `--format` reject invalid values loudly instead of silently falling back.
4. **Workdir resolution.** Commands that accept `[workdir]` (`edit`, `cover`, `publish`) accept either the `.clipyk/<name>` workdir itself or the parent folder containing the source video. If multiple runs exist in a folder, non-interactive shells error and list the exact candidate paths to pass.
5. **Caching & reruns.** `produce` caches intermediate artifacts (transcript, cutlist, beat sheet, `production.json`, `render-props.json`, `command.json`) inside `--workdir` (default: `<input dir>/.clipyk/<name>`). Rerunning with tweaked visual/caption flags reuses cached transcription where valid.
6. **Non-interactive publishing.** Always pass `--yes` (`-y`) and either `--accounts <ids>` or `--all` (optionally filtered by `--platforms`) when automating `publish`. Use `--dry-run` first to inspect payloads without posting.

---

## Commands

### 1. Root Command: `clipyk [path]`

```sh
clipyk [path]
clipyk --version
clipyk --help
```

- **`[path]`** (optional): Existing video file or folder of clips.
  - On a non-TTY (scripts/agents): immediately delegates to `clipyk produce <path>`.
  - On a TTY: launches the interactive produce wizard pre-filled with `<path>`.
- **No arguments**: prints `--help` on a non-TTY; opens the interactive main menu on a TTY.

---

### 2. `clipyk produce [input]`

Runs the end-to-end video editing pipeline: ingest, transcribe, repair ASR mishearings, detect silences/fillers/retakes, build cutlist, plan graphics/SFX/captions (when enabled), and render the final video.

```sh
clipyk produce <input> [options]
```

**Arguments:**

- `[input]`: Path to a source video file, or a folder of clips to concatenate before producing. Omitting `[input]` opens the interactive wizard on a TTY and errors on a non-TTY.

#### Input, Output & Execution Options

| Flag                             | Values / Type     | Default                   | Description                                                                                                                                              |
| :------------------------------- | :---------------- | :------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-o, --out <path>`               | File path         | `<input>.clipyk.mp4`      | Output video path.                                                                                                                                       |
| `--workdir <dir>`                | Directory path    | `<input dir>/.clipyk`     | Cache and work directory for intermediate JSON/media artifacts.                                                                                          |
| `--sort <order>`                 | `name` \| `mtime` | `name`                    | When `<input>` is a folder, clip concatenation order: `name` (codepoint sort) or `mtime` (oldest first).                                                 |
| `--no-render`                    | Boolean           | Renders by default        | Stop after writing `production.json` and `render-props.json` without encoding video.                                                                     |
| `--review`                       | Boolean           | `false`                   | Implies `--no-render` and opens the web editor so cuts/graphics can be reviewed before rendering once. Conflicts with `--no-open-editor`.                |
| `--mezzanine` / `--no-mezzanine` | Boolean           | Off (`--no-mezzanine`)    | Re-encode a dense-keyframe mezzanine file before rendering (`--mezzanine`) vs. rendering directly from the source (`--no-mezzanine`).                    |
| `--concurrency <n>`              | Positive integer  | `CPU cores - 2` (min `2`) | Number of parallel browser tabs used during frame rendering. Lower this if rendering crashes with out-of-memory errors. Config key: `renderConcurrency`. |

#### Cleanup, Silence & Retake Cuts

| Flag                      | Values / Type                                               | Default       | Description                                                                                                                                                          |
| :------------------------ | :---------------------------------------------------------- | :------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--cleanup <level>`       | `exact` \| `light` \| `standard` \| `aggressive` \| `tight` | `standard`    | Controls pause tightening, filler removal, and head/tail trimming (see table below).                                                                                 |
| `--noise-db <db>`         | Float (e.g. `-30`)                                          | Auto-measured | Override the acoustic silence detection threshold in dB.                                                                                                             |
| `--blooper-marker <word>` | String (e.g. `blooper`)                                     | Off           | Cut the flubbed take whenever the speaker says this word out loud; removal runs back to the start of the spoiled sentence, and retake collapsing runs automatically. |
| `--collapse-retakes`      | Boolean                                                     | `false`       | Legacy no-op kept for replay compatibility; retake collapsing runs automatically whenever `--blooper-marker` is set.                                                 |

**Cleanup Level Policies:**

| Level        | Min Pause Cut | Tightened Gap | Remove Fillers (`um`, `uh`, etc.) | Lead / Tail Keep  |
| :----------- | :------------ | :------------ | :-------------------------------- | :---------------- |
| `exact`      | None          | None          | No                                | Uncut             |
| `light`      | `1.2s`        | `0.30s`       | No                                | `0.35s` / `0.45s` |
| `standard`   | `0.7s`        | `0.22s`       | Yes                               | `0.25s` / `0.35s` |
| `aggressive` | `0.5s`        | `0.18s`       | Yes                               | `0.12s` / `0.15s` |
| `tight`      | `0.3s`        | `0.18s`       | Yes                               | `0.12s` / `0.15s` |

#### Aspect Ratio, Resolution, Framing & Video Encoding

| Flag                    | Values / Type                                                                       | Default    | Description                                                                                                                                                 |
| :---------------------- | :---------------------------------------------------------------------------------- | :--------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--aspect <ratio>`      | `9:16` \| `16:9` \| `original`                                                      | `9:16`     | Output frame shape: vertical (`9:16`), landscape (`16:9`, 1920x1080), or match source (`original`).                                                         |
| `--resolution <height>` | `1080` \| `1440` \| `2160` \| `auto`                                                | `1080`     | Output resolution height; `auto` keeps source resolution capped at `2160`. Config key: `resolution`.                                                        |
| `--source-fit <mode>`   | `cover` \| `contain`                                                                | `cover`    | `cover` crops source to fill the frame; `contain` shows the full source inset over a backdrop (useful for landscape screen recordings in a vertical frame). |
| `--source-is-edited`    | Boolean                                                                             | `false`    | Tell clipyk the source already has burned-in text/graphics so it keeps its own graphics off without waiting for detection.                                  |
| `--crf <value>`         | Integer `0`–`51`                                                                    | `18`       | x264 Constant Rate Factor quality (lower = higher quality, `18` is visually near-lossless). Config key: `crf`. Env: `CLIPYK_FFMPEG_CRF`.                    |
| `--preset <preset>`     | `ultrafast` \| `veryfast` \| `fast` \| `medium` \| `slow` \| `slower` \| `veryslow` | `veryfast` | x264 encoding speed/compression preset. Config key: `ffmpegPreset`. Env: `CLIPYK_FFMPEG_PRESET`.                                                            |

#### Camera Motion & Subject Tracking

| Flag                                 | Values / Type | Default      | Description                                                                                                                                          |
| :----------------------------------- | :------------ | :----------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--add-jump-cuts` / `--no-jump-cuts` | Boolean       | On           | Enable or disable subtle punch-in zooms at cut boundaries that conceal jump cuts (face-only guard prevents punching screen shares).                  |
| `--no-zoom`                          | Boolean       | Zoom enabled | Static camera: disables all camera motion (both idle push and cut punch-ins). Useful for tight framings where zooming would crop the speaker's head. |
| `--subject-tracking`                 | Boolean       | `false`      | Run ffmpeg face detection per kept span to classify each span as face vs. screen independently (by default all spans share the whole-take verdict).  |

#### Transcription & Captions

| Flag                                                   | Values / Type                                             | Default                                      | Description                                                                                                                                                                                    |
| :----------------------------------------------------- | :-------------------------------------------------------- | :------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--captions` / `--no-captions`                         | Boolean                                                   | On                                           | Toggle burned-in word-timed captions (disabling also disables CTA keyword styling on the caption track).                                                                                       |
| `--caption-theme <preset>`                             | `default` \| `founder` \| `punch` \| `boxed` \| `minimal` | `default`                                    | Visual style preset for burned-in captions. Config key: `captionTheme`.                                                                                                                        |
| `--choreograph-captions` / `--no-choreograph-captions` | Boolean                                                   | Off                                          | Use the fast LLM to group captions into semantic phrases (`hook`, `body`, `impact`) and emphasize key words. Config key: `choreographCaptions`.                                                |
| `--caption-choreography <path>`                        | JSON file path                                            | None                                         | Supply a deterministic `caption-choreography.json` (`phrases` + `"w<ms>"` word `emphasisScale`), bypassing the LLM.                                                                            |
| `--no-caption-retime`                                  | Boolean                                                   | Retime enabled                               | Time captions directly from source transcript stamps instead of running an extra whisper pass on the cut audio.                                                                                |
| `--transcript <path>`                                  | File path                                                 | None                                         | Inject an existing transcript JSON file instead of running whisper.                                                                                                                            |
| `--dictionary <terms>`                                 | Comma-separated string                                    | Config `dictionary`                          | Terms of art (e.g. `"JSON, clipyk, Genkit"`). Biases whisper (`--prompt`), vouches terms during ASR repair, and canonicalizes caption casing. Replaces config's `dictionary` for this run.     |
| `--speaker <who>`                                      | String                                                    | Config `speaker`                             | Speaker identity (e.g. `"Ahsan, host of Code with Ahsan"`). Helps ASR repair recognize proper nouns and speaker names. Env: `CLIPYK_SPEAKER`.                                                  |
| `--no-repair`                                          | Boolean                                                   | Repair enabled                               | Skip the LLM ASR mishearing repair pass so captions use raw whisper output.                                                                                                                    |
| `--whisper-model <name>`                               | String                                                    | `small.en`                                   | Local whisper.cpp model name (e.g. `base.en`, `small.en`, `medium.en`). Config key: `model`. Env: `CLIPYK_MODEL`.                                                                              |
| `--whisper-language <code>`                            | Language code                                             | `en`                                         | Language code for multilingual whisper models (e.g. `ur`, `de`, `auto`). Config key: `language`.                                                                                               |
| `--whisper-translate`                                  | Boolean                                                   | `false`                                      | Translate non-English speech to English captions (`whisper -tr`). Pair with `--whisper-language` for the source language.                                                                      |
| `--whisper-backend <backend>`                          | `local` \| `remote`                                       | `local` (or `remote` if `whisperUrl` is set) | `local` runs `whisper-cli` on-machine; `remote` posts audio to the OpenAI-compatible server in `CLIPYK_WHISPER_URL` / config `whisperUrl`. Pass `local` to opt out of a configured remote URL. |

#### AI Producer, Graphics, Highlight Clipping & Audio/SFX

| Flag                        | Values / Type                                                                                                                                                                                                                                                                                                                       | Default             | Description                                                                                                                                                                                                               |
| :-------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--produce`                 | Boolean                                                                                                                                                                                                                                                                                                                             | `false`             | Run the LLM producer brain to plan title cards, motion graphics, and layout beats.                                                                                                                                        |
| `--intent <text>`           | String                                                                                                                                                                                                                                                                                                                              | None                | Creative brief describing what the video should be (e.g. `"educational video about agents"`). Steers the LLM producer.                                                                                                    |
| `--clip <seconds>`          | Positive float                                                                                                                                                                                                                                                                                                                      | Off                 | Extract and produce only the strongest `~N`-second highlight window of a long take. Requires `--produce`. Sources already at or under `N` seconds are produced whole.                                                     |
| `--clip-window <start:end>` | Word index range                                                                                                                                                                                                                                                                                                                    | Internal            | Internal replay flag written into `command.json` by `--clip` runs so re-renders replay the exact highlight window without calling the LLM again.                                                                          |
| `--scenes <path>`           | JSON file path                                                                                                                                                                                                                                                                                                                      | None                | Supply hand-authored `Scene[]` JSON directly, bypassing the LLM producer.                                                                                                                                                 |
| `--force-component <id>`    | `TitleCard` \| `StatCard` \| `RuleCard` \| `StrikethroughReveal` \| `BulletList` \| `FlowDiagram` \| `TerminalMock` \| `ChatMock` \| `ScreenshotFrame` \| `IsometricDiagram` \| `TechBadge` \| `ValidationChecklist` \| `UploadProgress` \| `CodeCard` \| `KeyShortcut` \| `SplitCompare` \| `AnnotationSpotlight` \| `MetricChart` | None                | Debug option: force every planned graphic to render with the specified scene component.                                                                                                                                   |
| `--sfx`                     | Boolean                                                                                                                                                                                                                                                                                                                             | Off (config `sfx`)  | Place sound effects from the bundled pack (and `~/.clipyk/sfx`) on producer-planned beats. Requires `--produce`.                                                                                                          |
| `--sfx-level <level>`       | `subtle` \| `normal` \| `meme`                                                                                                                                                                                                                                                                                                      | `normal`            | Sound design density (`meme` unlocks meme-tagged sounds). Implies `--sfx`. Config key: `sfxLevel`.                                                                                                                        |
| `--sfx-plan <path>`         | JSON file path                                                                                                                                                                                                                                                                                                                      | None                | Supply a deterministic `sfx-plan.json` (`level` + `placements`), bypassing the LLM.                                                                                                                                       |
| `--audio-enhance <preset>`  | `off` \| `clean` \| `studio`                                                                                                                                                                                                                                                                                                        | `off`               | Speech audio mastering: `off` (loudness normalization only), `clean` (denoise + highpass), `studio` (denoise + de-ess + presence boost). Config key: `audioEnhance`.                                                      |
| `--screen-taste`            | Boolean                                                                                                                                                                                                                                                                                                                             | `false`             | Run the Screen Taste Director (LLM + OCR) to plan screen-recording zooms, spotlight highlights, and contextual PII blur (runs OCR frame scan automatically when an LLM provider is active, without requiring `--redact`). |
| `--no-llm`                  | Boolean                                                                                                                                                                                                                                                                                                                             | `false`             | Disable all internal LLM calls (repair, producer, logo finder, scene-caption reconciliation) for deterministic agent workflows.                                                                                           |
| `--screen-plan <path>`      | JSON file path                                                                                                                                                                                                                                                                                                                      | None                | Supply a deterministic `screen-plan.json` (zooms, spotlights, PII/secret redactions).                                                                                                                                     |
| `--chapters <path>`         | JSON file path                                                                                                                                                                                                                                                                                                                      | None                | Supply a deterministic `chapters.json` for YouTube chapters and chunk boundaries.                                                                                                                                         |
| `--cuts <path>`             | JSON file path                                                                                                                                                                                                                                                                                                                      | None                | Supply a deterministic cut-review JSON to approve or veto candidate cuts.                                                                                                                                                 |
| `--instructions <path>`     | Markdown file path                                                                                                                                                                                                                                                                                                                  | None                | Path to a Markdown taste/editing guide (e.g. `INSTRUCTIONS.md`) fed to the Screen Taste Director.                                                                                                                         |
| `--library-dir <dir>`       | Directory path                                                                                                                                                                                                                                                                                                                      | `~/.clipyk/library` | Hidden/internal flag to override the overlay library directory.                                                                                                                                                           |

#### Color Grading, Watermark & Cover Image

| Flag                                        | Values / Type              | Default                     | Description                                                                                                                                                                  |
| :------------------------------------------ | :------------------------- | :-------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--color-grade <look>` / `--no-color-grade` | Preset or `.cube` filename | Off (config `colorGrade`)   | Apply a parametric color preset (`talking-head`, `teal-orange`, `filmic-fade`, `cwa`, `punchy`, `mono`) or a `.cube` LUT filename from `~/.clipyk/luts`.                     |
| `--watermark` / `--no-watermark`            | Boolean                    | Off (config `watermark`)    | Toggle the `"made with clipyk"` wordmark in the top-left safe area.                                                                                                          |
| `--cover <path>` / `--no-cover`             | File path                  | Off (`--no-cover`)          | Opt-in: write a cover JPEG beside the video (e.g. `--cover reel.cover.jpg`).                                                                                                 |
| `--cover-in-video` / `--no-cover-in-video`  | Boolean                    | Off (config `coverInVideo`) | Overlay the cover image onto the opening frames until the first spoken word (max `0.5s`) for platforms that use frame 1 as the thumbnail. Does not shift audio/video timing. |
| `--cover-text-reset`                        | Boolean                    | `false`                     | Overwrite a user-edited cover headline (set via `clipyk cover --text`) with this run's newly generated headline.                                                             |

#### Redaction & Privacy (OCR)

| Flag                       | Values / Type                   | Default | Description                                                                                                                  |
| :------------------------- | :------------------------------ | :------ | :--------------------------------------------------------------------------------------------------------------------------- |
| `--redact` / `--no-redact` | Boolean                         | Off     | Opt-in: scan frames with OCR to redact exposed API keys and credentials.                                                     |
| `--redact-pii`             | Boolean                         | `false` | Also redact personal identifiable data (emails, phone numbers, IPs, credit cards, home usernames). Implies `--redact`.       |
| `--redact-style <style>`   | `blur` \| `pixelate` \| `solid` | `blur`  | Visual redaction effect applied over detected regions.                                                                       |
| `--redact-text <text>`     | String (repeatable)             | None    | Exact literal secret string to redact in addition to built-in detectors. May be passed multiple times; commas are preserved. |
| `--redact-pattern <regex>` | Regex (repeatable)              | None    | Custom regular expression to redact in addition to built-in detectors. May be passed multiple times.                         |

#### LLM Provider & Model Options

| Flag                    | Values / Type                                                                  | Default          | Description                                                                                                                                                                                                                                                                                                               |
| :---------------------- | :----------------------------------------------------------------------------- | :--------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--llm <provider>`      | `antigravity` \| `claude` \| `claude-cli` \| `codex-cli` \| `gemini` \| `mock` | Auto-detected    | LLM provider for `--produce`, repair, choreography, and YouTube packs. Auto-detection order: `antigravity` (if `agy` CLI installed) -> `claude-cli` (if `claude` CLI installed) -> `codex-cli` (if `codex` CLI installed) -> `gemini` (if `GEMINI_API_KEY` set) -> `claude` (if `ANTHROPIC_API_KEY` set) -> `claude-cli`. |
| `--llm-model <id>`      | Model ID                                                                       | Provider default | Override the provider's primary model (used for editorial beat sheets).                                                                                                                                                                                                                                                   |
| `--llm-fast-model <id>` | Model ID or `same`                                                             | Provider default | Model for mechanical LLM calls (ASR repair, scene props). Pass `same` to disable tiering. Config key: `fastModel`. Env: `CLIPYK_FAST_MODEL`.                                                                                                                                                                              |
| `--llm-effort <level>`  | `low` \| `medium` \| `high` \| `xhigh`                                         | Provider default | Reasoning effort level for `antigravity`, `codex-cli`, or `gemini`. Config key: `llmEffort`.                                                                                                                                                                                                                              |
| `--agent [tool]`        | `auto` \| `antigravity` \| `claude-code` \| `codex` \| `gemini-cli`            | —                | Delegate the entire workflow (editorial planning, bespoke AI graphics, `--no-llm` render, and visual audit) to your installed coding CLI using your active subscription and latest model.                                                                                                                                 |
| `--agent-prompt-only`   | flag                                                                           | `false`          | With `--agent`, stage `<workdir>/agent-brief/BRIEF.json` and `PROMPT.md` and print the launch command without spawning the coding CLI.                                                                                                                                                                                    |

#### YouTube Pack & AI Thumbnail

| Flag                         | Values / Type | Default                 | Description                                                                                                                                                                         |
| :--------------------------- | :------------ | :---------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--youtube` / `--no-youtube` | Boolean       | Off (config `youtube`)  | Generate a YouTube metadata pack (`<out>.youtube.md` with SEO titles, description, hashtags, tags) plus an AI thumbnail (requires `GEMINI_API_KEY` for thumbnail image generation). |
| `--portrait <path>`          | Image path    | Config `portrait`       | Creator portrait photo used as likeness reference for the AI thumbnail. Without one, the frame-grab cover is used.                                                                  |
| `--audience <text>`          | String        | Config `audience`       | Target viewer description (e.g. `"junior web devs learning AI tooling"`). Steers YouTube titles/tags and thumbnail concept.                                                         |
| `--thumbnail-brief <text>`   | String        | Config `thumbnailBrief` | Standing visual instruction the AI thumbnail concept must honor (e.g. `"always show the terminal, never stock imagery"`).                                                           |

#### Editor Handoff

| Flag                                 | Values / Type | Default                                 | Description                                                                                    |
| :----------------------------------- | :------------ | :-------------------------------------- | :--------------------------------------------------------------------------------------------- |
| `--open-editor` / `--no-open-editor` | Boolean       | Config `openEditorAfterProduce` (`ask`) | Force opening the web editor after `produce` finishes, or suppress both opening and prompting. |
| `--editor-port <n>`                  | Port integer  | `5174`                                  | Port for the editor server started by `--open-editor` or `--review`.                           |

---

### 3. `clipyk transcribe <input>`

Runs the pipeline only through transcription, acoustic analysis, and cutlist reporting. Does not create a mezzanine or render video.

```sh
clipyk transcribe <input> [options]
```

**Arguments:**

- `<input>` (required): Input video file.

**Options:**

- `--cleanup <level>`: `exact` | `light` | `standard` | `aggressive` | `tight` (default: `standard`).
- `--transcript <path>`: Inject an existing transcript JSON instead of running whisper.
- `--noise-db <db>`: Override measured silence threshold (e.g. `-30`).
- `--workdir <dir>`: Cache/work directory.
- `--whisper-model <name>`: Transcription model (e.g. `base.en`, `small.en`, `medium.en`).
- `--whisper-language <code>`: Language code for multilingual models (e.g. `ur`, `de`, `auto`).
- `--whisper-translate`: Translate speech to English captions (`whisper -tr`).
- `--whisper-backend <backend>`: `local` | `remote`.
- `--groq`: Shorthand for Groq Whisper (`GROQ_API_KEY`, auto-chunked for >24 MB recordings).
- `--json`: Print machine-readable JSON (`workdir`, indexed `words`, `cutCandidates`) to stdout.

---

### 4. `clipyk analyze <input>` (alias: `analyse`)

Analyzes a take (or folder of clips) and exports the planned cuts as NLE timeline markers, a Premiere project with cuts/camera keyframes/SRT captions, or a standalone cut MP4 clip. Runs with no LLM calls and no full video render.

```sh
clipyk analyze <input> [options]
```

**Arguments:**

- `<input>` (required): Input video file or folder of clips.

**Options:**

| Flag                          | Values / Type                                                                   | Default               | Description                                                               |
| :---------------------------- | :------------------------------------------------------------------------------ | :-------------------- | :------------------------------------------------------------------------ |
| `--format <format>`           | `fcpxml` \| `resolve-edl` \| `premiere-xml` \| `premiere-project` \| `cut-clip` | `fcpxml`              | Export format (see details below).                                        |
| `--out <path>`                | File path                                                                       | `<input>.<ext>`       | Output file path.                                                         |
| `--cleanup <level>`           | `exact` \| `light` \| `standard` \| `aggressive` \| `tight`                     | `standard`            | Cleanup aggressiveness.                                                   |
| `--transcript <path>`         | File path                                                                       | None                  | Inject transcript JSON instead of running whisper.                        |
| `--noise-db <db>`             | Float                                                                           | Auto-measured         | Override silence threshold in dB.                                         |
| `--workdir <dir>`             | Directory path                                                                  | `<input dir>/.clipyk` | Cache/work directory.                                                     |
| `--whisper-model <name>`      | String                                                                          | `small.en`            | Whisper model for this run.                                               |
| `--whisper-language <code>`   | Language code                                                                   | `en`                  | Language code for multilingual whisper models.                            |
| `--whisper-backend <backend>` | `local` \| `remote`                                                             | Auto                  | Local whisper.cpp or remote OpenAI-compatible whisper server.             |
| `--blooper-marker <word>`     | String                                                                          | Off                   | Mark flubbed takes wherever the speaker says this word.                   |
| `--collapse-retakes`          | Boolean                                                                         | `false`               | Legacy no-op (retake marking runs automatically with `--blooper-marker`). |
| `--sort <order>`              | `name` \| `mtime`                                                               | `name`                | Folder input clip ordering.                                               |

**Export Formats (`--format`):**

- `fcpxml` (`.fcpxml`): Final Cut Pro XML with labelled cut markers.
- `resolve-edl` (`.edl`): DaVinci Resolve coloured timeline markers (use this instead of `fcpxml` for Resolve, since Resolve's FCPXML import drops markers).
- `premiere-xml` (`.xml`): Adobe Premiere Pro markers XML.
- `premiere-project` (`.project.xml`): Adobe Premiere Pro sequence with cuts already applied, camera keyframes, and a sidecar `.srt` captions file.
- `cut-clip` (`.cut.mp4`): Cut video rendered at source resolution via ffmpeg plus a `.words.json` sidecar containing word timestamps on the cut timeline. Single input file only.

---

### 5. `clipyk separate [video]`

Splits a video into a silent video file (video stream copied, audio stripped) and a standalone audio file for external audio processing (e.g. Adobe Podcast Enhance, Audacity, iZotope).

```sh
clipyk separate <video> [--silent-out <path>] [--audio-out <path>]
```

**Arguments:**

- `[video]`: Path to video file. Required when non-interactive (on a TTY, scans the current directory and lets you pick).

**Options:**

- `--silent-out <path>`: Output path for the silent video (default: `<base>_silent.<ext>`).
- `--audio-out <path>`: Output path for the extracted audio (default: `<base>_audio.mp3`).

---

### 6. `clipyk combine [video] [audio]`

Muxes a silent video with an enhanced audio track into a single combined video file.

```sh
clipyk combine <video> <audio> [-o <path>]
```

**Arguments:**

- `[video]`: Path to video file.
- `[audio]`: Path to enhanced audio file.
- When **both** arguments are supplied, performs a non-interactive ffmpeg mux and exits. When either argument is omitted on a TTY, opens the interactive combine-and-produce wizard (errors on a non-TTY).

**Options:**

- `-o, --out <path>`: Output video path (default: `<base>_combined.<ext>`).

---

### 7. `clipyk edit [workdir]`

Starts the local HTTP server and opens the interactive browser-based timeline, transcript, caption, graphic, overlay, redaction, cover, and publish editor.

```sh
clipyk edit [workdir] [--port <n>] [--no-open]
```

**Arguments:**

- `[workdir]` (optional): A work directory containing `render-props.json`, or the folder where you ran `produce`. When omitted, opens on a project picker showing recent runs and a folder browser.

**Options:**

- `--port <n>`: Port to listen on (default: `5174`). When explicitly passed, refuses to silently switch ports if busy.
- `--no-open`: Start the server without opening a browser window.

_Note:_ In a source checkout, run `bun run build` (or `bun --filter @clipyk/editor build`) once before running `clipyk edit`.

#### Standalone single-file HTML editor (`bun run build:standalone`)

To use the full web editor in static environments (such as Gemini Canvas or a saved `.html` file) without running a live server, build a self-contained HTML bundle:

```sh
bun run build:standalone [--workdir <dir>] [--embed-video] [-o <out.html>]
```

- `--workdir <dir>` (`-w`): Optional workdir to preload (`render-props.json`, `overrides.json`, `transcript.json`).
- `--embed-video`: Optional flag to inline a lightweight 360p preview proxy of the workdir's video.
- `-o <out.html>` (`--out`): Output HTML path (default: `apps/editor/dist/clipyk-standalone.html`).

The standalone editor includes a docked top bar to stream long local videos or workdir folders directly from disk (`showDirectoryPicker` / `webkitdirectory` / local video picker), save `overrides.json` back to disk when read/write access is granted, or download/copy `overrides.json` for local CLI rendering.

---

### 8. `clipyk cover [workdir]`

Regenerates a produced workdir's cover JPEG with a new headline and/or a different frame timestamp in seconds, without re-rendering the video.

```sh
clipyk cover [workdir] [--text <headline>] [--at <seconds>] [--from final|source] [--out <path>]
```

**Arguments:**

- `[workdir]` (optional): Work directory or the folder where you ran `produce` (default: current directory `.`).

**Options:**

| Flag                | Values / Type       | Default                                  | Description                                                                                                                                                       |
| :------------------ | :------------------ | :--------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--text <headline>` | String              | Keep existing headline                   | New banner headline (capped at `9` words; trimmed result is printed). Persisted as user-owned across future `produce` runs unless `--cover-text-reset` is passed. |
| `--at <seconds>`    | Float (seconds)     | Reuse existing still                     | Extract a new frame at this timestamp. Omitting `--at` skips ffmpeg completely and reuses the last still.                                                         |
| `--from <video>`    | `final` \| `source` | `final`                                  | Which video `--at` reads: `final` (finished render with burned-in captions/graphics/watermark) or `source` (original take framed like `produce`).                 |
| `--out <path>`      | File path           | Project's cover path (`<out>.cover.jpg`) | Write the JPEG to a one-off path for this run only without changing the project's saved cover location.                                                           |

---

### 9. `clipyk publish [workdir]`

Publishes or schedules a finished render to connected social accounts through a self-hosted [Postiz](https://postiz.com) instance. Requires a finished render and a YouTube/social pack in the workdir (generated via `produce --youtube` or approved in the editor).

```sh
clipyk publish [workdir] [options]
```

**Prerequisites:**

- `postizUrl` set in `~/.clipyk/config.json` (e.g. `"https://postiz.example.com"` or `"http://localhost:5000"`).
- `CLIPYK_POSTIZ_API_KEY` set in the environment or `~/.clipyk/.env`.

**Arguments:**

- `[workdir]` (optional): Work directory or parent folder (default: current directory `.`).

**Options:**

| Flag                        | Values / Type                                                                  | Default             | Description                                                                                                            |
| :-------------------------- | :----------------------------------------------------------------------------- | :------------------ | :--------------------------------------------------------------------------------------------------------------------- |
| `--at <iso>`                | Future ISO-8601 timestamp                                                      | Publish immediately | Schedule the post instead of publishing now (e.g. `2026-09-01T08:00:00+02:00`).                                        |
| `--platforms <list>`        | Comma-separated: `linkedin`, `instagram`, `tiktok`, `x`, `facebook`, `youtube` | All connected       | Filter target accounts to these platforms.                                                                             |
| `--accounts <ids>`          | Comma-separated Postiz integration IDs                                         | Prompt on TTY       | Explicit target account IDs (recommended for non-interactive/agent runs).                                              |
| `--all`                     | Boolean                                                                        | `false`             | Publish to every connected account (after `--platforms` filtering if both are given).                                  |
| `--dry-run`                 | Boolean                                                                        | `false`             | Print resolved targets and exact API payloads without uploading or posting.                                            |
| `-y, --yes`                 | Boolean                                                                        | `false`             | Skip interactive confirmation prompt.                                                                                  |
| `--force`                   | Boolean                                                                        | `false`             | Publish again even if the workdir already has a publish receipt.                                                       |
| `--youtube-privacy <level>` | `private` \| `unlisted` \| `public`                                            | `private`           | Visibility setting for YouTube uploads.                                                                                |
| `--delivery <mode>`         | `auto` \| `master`                                                             | `auto`              | `auto` builds and caches a `<=1080p` `~10 Mbps` delivery encode in the workdir; `master` uploads the untouched render. |

---

### 10. `clipyk studio <renderProps>` (Deprecated)

Remotion Studio has been removed from `@clipyk/renderer`. Running this command prints guidance to use `clipyk edit <workdir>` for local visual review and exits with code `1`.

```sh
clipyk studio <renderProps> [--video-dir <dir>]
```

**Arguments:**

- `<renderProps>` (required): Path to a workdir's `render-props.json`.

**Options:**

- `--video-dir <dir>`: Public directory containing the source video (default: directory containing `<renderProps>`).

---

### 11. `clipyk setup`

One-command onboarding that installs `ffmpeg`, `whisper.cpp`, and a transcription model into `~/.clipyk`, and optionally configures an LLM provider.

```sh
clipyk setup [--model <name>] [--skip-llm] [--force] [-y]
```

**Options:**

- `--model <name>`: Whisper model to download (default: config `model`, i.e. `small.en`).
- `--skip-llm`: Skip LLM provider configuration (only needed when using `--produce`).
- `--force`: Re-download managed binaries/models even if already present.
- `-y, --yes`: Non-interactive mode; accept the install plan and skip prompts.

---

### 12. `clipyk doctor`

Verifies all runtime prerequisites (ffmpeg, ffprobe, whisper-cli, model file, browser/renderer, editor build, LLM provider credentials) and prints actionable fixes for anything missing. Exits with code `1` if any check fails.

```sh
clipyk doctor
```

---

### 13. `clipyk telemetry [action]`

Inspects or toggles anonymous usage telemetry (stored in `~/.clipyk/telemetry.json`).

```sh
clipyk telemetry [on|off|status]
```

**Arguments:**

- `[action]`: `on`, `off`, or `status` (default: `status`).

Can also be disabled via environment variables `CLIPYK_TELEMETRY=0` or `DO_NOT_TRACK=1`.

---

## Common Agent Editing Recipes

### Fast Rough Cut (Silence + Fillers Removed, Captions Burned In, No LLM)

```sh
clipyk produce raw.mp4 \
  --cleanup standard \
  --aspect 9:16 \
  --caption-theme founder \
  --no-open-editor
```

### Full AI-Produced Short with Graphics, SFX & Audio Cleanup

```sh
clipyk produce raw.mp4 \
  --produce \
  --intent "60-second developer tip about TypeScript generics" \
  --speaker "Jane Doe" \
  --dictionary "TypeScript, Zod, pnpm" \
  --cleanup aggressive \
  --sfx --sfx-level normal \
  --audio-enhance studio \
  --color-grade talking-head \
  --caption-theme punch \
  --choreograph-captions \
  --no-open-editor \
  -o final-short.mp4
```

### Extract Best 45-Second Highlight Clip from a Long Recording

```sh
clipyk produce podcast-take.mp4 \
  --produce \
  --clip 45 \
  --aspect 9:16 \
  --no-open-editor \
  -o highlight-45s.mp4
```

### Screen Recording with Landscape Fit, Redaction & Screen Taste Director

```sh
clipyk produce demo-recording.mp4 \
  --aspect 16:9 \
  --source-fit contain \
  --screen-taste \
  --instructions ./INSTRUCTIONS.md \
  --redact --redact-pii --redact-style blur \
  --redact-text "my-secret-token" \
  --no-jump-cuts \
  --no-open-editor
```

### Concatenate a Folder of Clips Recorded with Blooper Markers

```sh
clipyk produce ./takes-folder \
  --sort mtime \
  --blooper-marker blooper \
  --cleanup aggressive \
  --no-open-editor \
  -o combined-edit.mp4
```

### External Audio Enhancement Roundtrip (`separate` -> enhance -> `combine` -> `produce`)

```sh
clipyk separate raw.mp4 --silent-out raw_silent.mp4 --audio-out raw_audio.mp3
# ... run external audio enhancer producing raw_enhanced.wav ...
clipyk combine raw_silent.mp4 raw_enhanced.wav -o raw_clean.mp4
clipyk produce raw_clean.mp4 --no-open-editor
```

### Export Cuts to DaVinci Resolve or Premiere Pro (No Render)

```sh
# DaVinci Resolve coloured timeline markers
clipyk analyze raw.mp4 --format resolve-edl --cleanup standard

# Premiere Pro sequence with cuts, camera keyframes, and .srt captions
clipyk analyze raw.mp4 --format premiere-project --cleanup standard
```

### Regenerate Cover Thumbnail Headline or Frame Without Re-Rendering

```sh
clipyk cover ./raw.mp4-folder --text "Stop Writing Boilerplate" --at 12.4 --from final
```

### Dry-Run and Schedule Publishing via Postiz

```sh
clipyk publish . --platforms youtube,linkedin --all --dry-run
clipyk publish . --platforms youtube,linkedin --all --youtube-privacy unlisted --at 2026-09-01T08:00:00+02:00 -y
```

---

## Configuration & Environment Reference

### Config File (`~/.clipyk/config.json`)

CLI flags always override `config.json` for a single run. Common keys:

- Binaries & models: `ffmpegPath`, `ffprobePath`, `whisperPath`, `modelDir`, `model`, `modelSources`, `browserExecutable`
- Remote whisper: `whisperUrl` (OpenAI-compatible `/v1` base URL), `whisperRemoteModel`
- Defaults for `produce`: `language`, `speaker`, `dictionary`, `fastModel`, `llmEffort`, `resolution`, `ffmpegPreset`, `crf`, `renderConcurrency`, `openEditorAfterProduce` (`ask` | `always` | `never`)
- Look, captions & audio: `captionTheme`, `choreographCaptions`, `colorGrade`, `theme`, `audioEnhance`, `sfx`, `sfxLevel`, `sfxBundledPack`, `watermark`, `coverInVideo`
- YouTube & publishing: `youtube`, `portrait`, `audience`, `thumbnailBrief`, `thumbnailModel`, `postizUrl`

### Environment Variables & `.env` Loading

`clipyk` automatically loads `.env` files in precedence order (real shell environment always wins over files):

1. `CLIPYK_ENV_FILE` (if set)
2. `.env` walking upward from the current working directory
3. `~/.clipyk/.env`

Key environment variables:

- **LLM providers**: `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`
- **Postiz publishing**: `CLIPYK_POSTIZ_API_KEY`
- **Remote Whisper**: `CLIPYK_WHISPER_URL`, `CLIPYK_WHISPER_API_KEY`, `CLIPYK_WHISPER_REMOTE_MODEL`
- **Binary & model overrides**: `CLIPYK_FFMPEG`, `CLIPYK_FFPROBE`, `CLIPYK_WHISPER`, `CLIPYK_MODEL_DIR`, `CLIPYK_MODEL`, `CLIPYK_FAST_MODEL`, `CLIPYK_BROWSER`
- **Encoding & behavior**: `CLIPYK_FFMPEG_PRESET`, `CLIPYK_FFMPEG_CRF`, `CLIPYK_SPEAKER`, `CLIPYK_OPEN_EDITOR`
- **Telemetry**: `CLIPYK_TELEMETRY=0`, `DO_NOT_TRACK=1`

---

## `ve` Deterministic Agent Workflow (Zero Internal LLM)

The CLI is also available as `ve` (`bun run ve ...` in a checkout, or `ve` when installed globally). When an external AI agent handles editorial taste (transcript repair, cut verification, highlight selection, graphics, screen focus, chapters, and 3D diagrams), use `--no-llm` and the deterministic JSON contracts below:

| Command / Flag                                                                                                                                                                    | Purpose                                                                                                                                                                                                              |
| :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ve sync <video> <audio> [-o <out>] [--max-offset <sec>] [--dry-run] [--audio-enhance <preset>] [--json]`                                                                         | Cross-correlate external audio against scratch video audio (GCC-PHAT) and mux in sync.                                                                                                                               |
| `ve audio <input> [-o <out>] [--preset clean\|studio\|off] [--json]`                                                                                                              | Deterministic audio mastering (denoise, EQ, de-ess, EBU R128 loudness normalization).                                                                                                                                |
| `ve relight <input> [-o <out>] [--preset golden-hour\|two-tone\|studio-portrait] [--intensity <0..1>] [--background-dim <0..1>] [--rim-strength <0..1>] [--dsr <ratio>] [--json]` | Local RVM virtual studio relighting (Tier 1 Pro): adaptive dehaze, analytic 3D dome relief, specular catchlights, rim kicker, and practical background lighting.                                                     |
| `ve transcribe <input> --groq --json`                                                                                                                                             | Fast Groq Whisper (`GROQ_API_KEY`, `whisper-large-v3-turbo`) with automatic long-audio chunking and JSON output (`workdir`, indexed `words`, `cutCandidates`).                                                       |
| `ve schema scenes [--json]`                                                                                                                                                       | Print the exact `Scene[]` JSON schema, component prop limits, and layout rules.                                                                                                                                      |
| `ve schema caption-choreography [--json]`                                                                                                                                         | Print the exact `CaptionChoreography` JSON schema, `"w<ms>"` key format, and example.                                                                                                                                |
| `ve schema sfx-plan [--json]`                                                                                                                                                     | Print the exact `ProductionSfx` JSON schema, available sound IDs, and example.                                                                                                                                       |
| `ve schema screen-plan [--json]`                                                                                                                                                  | Print the exact `ScreenPlan` JSON schema (zooms, spotlights, redactions) and example.                                                                                                                                |
| `ve schema theme \| caption-themes \| cuts \| chapters \| transcribe \| all [--json]`                                                                                             | Print theme defaults/`--accent` usage, caption preset behaviors, `cuts`/`chapters` shapes, `transcribe --json` word shape (`i`, `text`, `start`, `end`), or all schemas combined.                                    |
| `ve iconify <query> [--json]` / `ve iconify-fetch <id>`                                                                                                                           | Search Iconify for brand logos/icons and download SVGs locally for `scenes.json` or overlays.                                                                                                                        |
| `ve diagram <spec.json> [-o <out.mp4>] [--preview-png <out.png>]`                                                                                                                 | Render a dark-mode animated isometric 3D technical diagram from a declarative JSON spec.                                                                                                                             |
| `ve motion check <file.motion> [--json]`                                                                                                                                          | Parse and validate a declarative `.motion` file with line-numbered errors.                                                                                                                                           |
| `ve motion inspect <file.motion> [--json]`                                                                                                                                        | Inspect element lifecycles, ASCII Gantt timeline, dead zones, offscreen/collision checks, and pacing flags (`animation-map.json`).                                                                                   |
| `ve tts "<text>" [-o <out.wav>] [--provider auto\|local\|openai\|elevenlabs\|synthetic] [--voice <name>] [--json]`                                                                | Synthesize narration audio via local CLI (`kokoro-tts`/`espeak-ng`/`say`), OpenAI, ElevenLabs, or offline synthetic cadence.                                                                                         |
| `ve motion still <file.motion> <timeSec> [-o <out.png>]`                                                                                                                          | Render a single preview PNG frame at `<timeSec>`.                                                                                                                                                                    |
| `ve motion sheet <file.motion> [-o <out.png>] [--frames <n>] [--cols <n>]`                                                                                                        | Render a timestamped contact sheet PNG of the full animation (defaults: 16 frames, 4 columns).                                                                                                                       |
| `ve motion sound <file.motion> [-o <out.wav>]`                                                                                                                                    | Synthesize procedural 48 kHz mono WAV SFX (`boom`, `hit`, `tick`, `pluck`, `whoosh`, `rise`, `typing`, `bed`).                                                                                                       |
| `ve motion render <file.motion> [-o <out>] [--alpha] [--no-sfx]`                                                                                                                  | Render H.264 MP4 (or transparent ProRes 4444 `.mov` with `--alpha`) with optional synthesized SFX muxed via FFmpeg.                                                                                                  |
| `ve screen-audit <video> [--screen-plan <path>] [--render-props <path>] [--strict] [--json]`                                                                                      | Verify screen-plan or render-props focus cues stay stationary from start to end without scroll/transition drift.                                                                                                     |
| `ve feedback list [workdir] [--json]` / `ve feedback resolve <id> [workdir]`                                                                                                      | Inspect or resolve spatial frame-pinned review comments left in `ve edit` (includes annotated frame PNGs).                                                                                                           |
| `ve produce <input> --no-llm --plan-only --no-open-editor --transcript <path> --scenes <path> --screen-plan <path> --chapters <path> --cuts <path>`                               | Write `render-props.json` and scene assets to `<workdir>` without rendering the final MP4 (alias for `--no-render`), ready for `ve edit <workdir>` or `bun run build:standalone --workdir <workdir> -o editor.html`. |
| `ve produce <input> --no-llm --transcript <path> --scenes <path> --screen-plan <path> --chapters <path> --cuts <path> --clip-window <start:end>`                                  | Fully deterministic render with zero internal LLM calls.                                                                                                                                                             |

### Declarative `.motion` DSL (`ve motion`)

Flat, line-oriented motion graphics rendered natively with `@napi-rs/canvas` and `ffmpeg` (zero external binaries):

- **Header:** `canvas WxH fps=30 duration=4.0 bg=transparent` (`video` alias accepted; `fps` 1–120, `duration` ≤ 120s).
- **Elements:** `text "..."`, `rect`, `circle`, `ring`, `line`, `group`, `repeat`, `burst`, `rays` with indented keyframe tracks (`PROP t:v t:v ... [ease] [dt=S]`).
- **Easings:** `linear`, `in`, `out`, `inout`, `incubic`, `outcubic`, `inoutcubic`, `inback`, `outback`, `inoutback`, `elastic`, `bounce`, `snap`, `glide`.
- **Theme color tokens:** `accent`, `surface`, `text`, `muted`, `bg`, `danger`, `success`, `border` (or any CSS/hex color).
- **Procedural SFX:** `sfx <boom|hit|tick|pluck|whoosh|rise|typing|bed> at=S [to=S] [gain=1] [f=HZ] [len=S]` (48 kHz mono WAV, peak-limited to prevent clipping).

### `ve qa <video>`

Run the 5-pillar broadcast QA audit (luminance/blank frames, dark pillarbox borders, temporal jumps, EBU R128 loudness/clipping, captions & `contain`-fit safe margins, and `screen-audit` drift checks):

- `--workdir <dir>`: clipyk workdir containing `render-props.json` and `subtitles.ass`.
- `--sheet <path>`: write an annotated PNG telemetry contact sheet (`qa-sheet.png`) with burned-in scene ID, timestamp, and status strip.
- `--dashboard <path>`: write a self-contained HTML QA telemetry dashboard (`qa-dashboard.html`) with luminance waveform, findings table, and embedded contact sheet.
- `--compare-before <path>` / `--compare-out <path>`: render a side-by-side Before vs. After comparison PNG.
- `--report <path>`: write structured `qa-report.json` with composite `score` (0–100) and `grade` (`A`–`F`).
- `--auto-patch`: apply safe surgical fixes (removes unsafe multi-word emphasis from `caption-choreography.json`) and write `qa-patches.json`.
- `--strict`: exit non-zero if any `error`-severity finding is detected.
- `--json`: print JSON QA report to stdout.

### `ve qa-compare`

Render a side-by-side Before vs. After comparison PNG from two videos or PNG frames:

- `--before <path>` / `--after <path>`: input video or PNG paths.
- `-o, --out <path>`: output comparison PNG path.
- `--at <sec>`: timestamp in seconds when comparing videos (default `1.0`).

### `ve otio <workdir>`

Export a clipyk workdir (`render-props.json`) to OpenTimelineIO (`.otio`) JSON with full clip spans, scene markers, and focus markers:

- `-o, --out <path>`: output `.otio` path (default `<workdir>/timeline.otio`).
- `--verify-roundtrip`: parse back the serialized `.otio` and verify spans round-trip cleanly.
- `--json`: print JSON summary.

### `ve beats <media>`

Analyze audio/video PCM energy onsets to estimate BPM and beat timestamps:

- `-o, --out <path>`: write beat analysis JSON (`bpm`, `confidence`, `beats`).
- `--snap-scenes <path>`: snap `startSec` of a scenes JSON array to the nearest beat within `--max-delta` seconds.
- `--json`: print JSON analysis to stdout.

### `ve memory` (Portable Video Memory, Graphics Vault & Creator Taste)

Persist distilled video history, manual override diffs, AI-generated graphics, lightweight 480p proxies, and a learned creator taste profile in a portable studio directory (`--studio <dir>`, `CLIPYK_STUDIO_DIR`, `config.studioDir`, or `~/.clipyk/studio`). Pointing `CLIPYK_STUDIO_DIR` at a synced Google Drive folder (`clipyk-studio/`) lets both local runs and fresh cloud sandboxes learn from previous videos and reuse graphics.

- **`ve memory archive <workdir>`**: Archive a finished workdir into `videos/<id>/` with `project-summary.json`, `overrides-diff.json` (diff of `overrides.json` + `feedback.json`), `scenes.json`, a 4x2 `style-sheet.jpg` contact sheet, an optional 480p `proxy.mp4`, and an optional full-quality `final.mp4` (`--video <path>`). Flags: `--studio <dir>`, `--id <slug>`, `--title <text>`, `--intent <text>`, `--speaker <text>`, `--tags <csv>`, `--star`, `--no-proxy`, `--no-sheet`, `--json`.
- **`ve memory list`**: List archived videos from `catalog.json`. Flags: `--studio <dir>`, `--starred`, `--tag <tag>`, `--limit <n>`, `--json`.
- **`ve memory inspect <id>`**: Inspect an archived video's summary, override diff, feedback rules, and paths to `style-sheet.jpg`, `proxy.mp4`, `final.mp4`, and `scenes.json`. Flags: `--studio <dir>`, `--json`.
- **`ve memory star <id>`**: Star (or `--unstar`) a video so creator taste distillation prioritizes your best reference edits. Flags: `--studio <dir>`, `--unstar`, `--json`.
- **`ve memory save-graphic <source>`**: Save an AI-generated graphic's source (`.motion`, isometric `diagram.json`, `takumi`/Canvas script, image, or clip) into `graphics/<id>/source/`, plus an optional rendered clip (`--render <path>`) and auto-generated `preview.jpg` (`--preview <path>`). Flags: `--studio <dir>`, `--id <slug>`, `--title <text>`, `--kind <motion|diagram|takumi|canvas|video|image|scene-preset>`, `--tags <csv>`, `--prompt <text>`, `--aspect <9:16|16:9|1:1>`, `--duration <sec>`, `--video-id <id>`, `--json`.
- **`ve memory graphics`**: List or search reusable AI-generated graphics in the studio vault. Flags: `--studio <dir>`, `--query <text>`, `--kind <kind>`, `--json`.
- **`ve memory taste`**: Show or recompute (`--learn`) `taste.json` and human-editable `taste.md` from starred videos (or all archived videos if none are starred). When `taste.md` exists, `ve produce` automatically loads it into `ProducerDirectorContext`. Flags: `--studio <dir>`, `--learn`, `--json`.
- **`ve memory scan <dir>`**: Recursively index a local folder (and nested subfolders) of previous videos, thumbnails, images, and clipyk workdirs in place using POSIX-relative paths and incremental `(mtime, size)` tracking, generating lightweight 4×2 `style-sheet.jpg` contact sheets for videos without copying raw media. Flags: `--studio <dir>`, `--label <name>`, `--max-depth <n>`, `--no-sheets`, `--prune`, `--json`.
- **`ve memory grab <source>`**: Extract a still frame (`--at <time>`) or trimmed clip (`--from <time> --to <time>`) from any indexed studio asset ID, archived video ID, or direct video path so the AI can reuse past footage/frames in new edits. Flags: `--studio <dir>`, `--at <time>`, `--from <time>`, `--to <time>`, `--reencode`, `-o, --output <path>`, `--json`.
- **`ve memory crop <source>`**: Crop a region from a previous thumbnail, image, or grabbed frame using normalized `0..1` coordinates (`--box x,y,w,h`) or pixel coordinates (`--px x,y,w,h`) with optional margin padding (`--pad <ratio>`). Flags: `--studio <dir>`, `--box <x,y,w,h>`, `--px <x,y,w,h>`, `--pad <ratio>`, `-o, --output <path>`, `--json`.
- **`ve memory context`**: Export a compact, token-budgeted LLM context pack (`taste.md`, `taste.json`, top matching/starred videos with `style-sheet.jpg` & `proxy.mp4` paths, matching reusable graphics with `source/` & `render` paths, matching scanned folder assets/thumbnails, and `~/.clipyk/library/`). Flags: `--studio <dir>`, `--from <dir>`, `--topic <text>`, `--refs <csv>`, `--kind <video|thumbnail|image>`, `--limit <n>`, `--json`.

### `ve skills` (or `clipyk skills`)

Install or update the 4 bundled creator-facing agent skills (`produce-video`, `custom-video-graphics`, `developer-video-graphics`, `isometric-story-diagram`) globally for coding agents (`~/.agents/skills` for Codex, Gemini CLI, OpenCode, and Antigravity, plus symlinks or copies for Claude Code, Cursor, and Windsurf). Writes a `~/.agents/skills/.clipyk-skills.json` version manifest so upgrades can be detected and re-applied cleanly:

- `-y, --yes`: install or update non-interactively (reuses previously selected agents if `.clipyk-skills.json` exists, otherwise defaults to `agents` and `claude-code`).
- `--agent <ids...>`: target agent IDs (`agents`, `claude-code`, `cursor`, `windsurf`).
- `--skill <names...>`: install only specific creator skills.
- `--copy`: write independent copies instead of symlinking from `~/.agents/skills`.
- `--check`: compare the installed `.clipyk-skills.json` version against this `clipyk` package version.
- `--list`: list bundled creator skills and supported global agent targets.
- `--json`: print JSON output.

## Creator Shorts Layouts & Components (Mehul-Style Parity)

- **Layouts (`11` total):** `full-bleed`, `video-top`, `pip-bubble`, `graphic-only`, `blurred-behind`, `lower-third`, `split-left`, `split-right`, plus **`graphic-top`** (100% × 56% full-bleed graphic on top, speaker on bottom 44%, seam captions at `y = 0.56`), **`speaker-card`** (pure dark full-frame canvas, top 58% graphic, seam captions, centered rounded bottom speaker card), and **`behind-speaker`** (full-frame graphic composited behind a local ONNX Robust Video Matting speaker cutout cached in `.clipyk/matte/`).
- **New Scene Components (`26` total):** `SocialPostCard`, `BrowserDocCard`, `RadialGauge`, `PodiumCompare`, `IdeWalkthrough`, `LinkedVideoCard`, `KineticHeadline`, `FeatureMatrix`, plus grouped multi-series comparison mode (`chartType: "grouped-bar"`, `categories`, `series`) on `MetricChart`.
- **CLI Flag Precedence:** `--accent` and `--accent2` always take precedence over cached `.clipyk/overrides.json` theme values.
