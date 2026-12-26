# AI Agent & Sandbox Workflow Guide

This guide explains how an AI agent sets up `clipyk` in a fresh sandbox, invokes the CLI easily without an external LLM API key (`--no-llm`), performs all LLM-powered editorial steps itself, and walks a user through the exact same interactive workflow as the `clipyk` CLI when the user uploads a video directly.

> **Agent Skill**: For the concise, triggerable intake and production checklist, load [`.agents/skills/produce-video/SKILL.md`](../.agents/skills/produce-video/SKILL.md).

---

## 1. One-Command Sandbox Setup & CLI Access

Run the agent setup script from the repository root:

```sh
bash ./scripts/agent-setup.sh
```

What it does:

1. **Installs workspace dependencies safely**: detects Node `< 20` (where `vp config` in the `prepare` script fails on `node:util` `styleText`) and runs `bun install --ignore-scripts`.
2. **Creates global-style CLI wrappers** in `~/.local/bin/ve` and `~/.local/bin/clipyk` pointing to `bun --bun <repo>/apps/cli/src/index.ts "$@"`.
   - If `~/.local/bin` is on `PATH`, run `ve ...` or `clipyk ...` from any folder.
   - Otherwise, run `~/.local/bin/ve ...` or `bun --bun <repo>/apps/cli/src/index.ts ...`.
   - Note: Always pass `--bun` when invoking TypeScript entrypoints directly if bare `bun <file>` fails to resolve workspace paths.
3. **Runs `ve doctor`** (non-fatal): verifies `ffmpeg`, `ffprobe`, and transcription config (e.g., Groq Whisper via `CLIPYK_WHISPER_API_KEY` / `~/.clipyk/.env` or local `whisper-cli`).
   - Seeing `✗ LLM provider` is expected in sandboxed environments — the AI agent itself acts as the LLM and passes `--no-llm`.
   - Seeing `✗ editor page` is expected unless `ve edit` is needed.

---

## 1.5 Launch Full Coding-CLI Agent Mode (`--agent`)

When running `clipyk` from your own terminal, you can hand the **entire** editorial, custom AI graphics, `--no-llm` render, and post-render audit workflow to your installed coding CLI (`agy`, `claude`, `codex`, or `gemini`) so it uses your active subscription's latest model with zero hardcoded model slugs:

```sh
ve produce input.mp4 --produce --intent "Explain our new architecture" --agent auto
# Or target a specific coding CLI:
ve produce input.mp4 --produce --agent antigravity
ve produce input.mp4 --produce --agent claude-code
ve produce input.mp4 --produce --agent codex
ve produce input.mp4 --produce --agent gemini-cli
# Stage BRIEF.json + PROMPT.md and print the command without spawning:
ve produce input.mp4 --produce --agent auto --agent-prompt-only
```

---

## 2. Agent-as-the-LLM (`--no-llm` Deterministic Pipeline)

Never pass `--produce`, `--choreograph-captions` (alone), or `--screen-taste` without `--no-llm` when no external LLM key/CLI is configured. Instead, run deterministic CLI steps and supply agent-authored JSON files:

| CLI LLM Feature                   | Agent Replacement (`--no-llm`)                                                                                                                                                                   | Schema / Reference                                  |
| :-------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------- |
| **ASR Transcript Repair**         | Run `ve transcribe <input> --groq --json` (or local whisper), fix misspellings/proper nouns in `transcript.json`, pass `--transcript <path>`                                                     | `transcript.json` (`words: [{ text, start, end }]`) |
| **Cut Review**                    | Inspect `cutCandidates` from `ve transcribe --json`, author `cuts.json` (`keep`/`cut` decisions), pass `--cuts <path>`                                                                           | `CutReviewFileSchema`                               |
| **Caption Choreography**          | Group kept words into semantic phrases (`hook` \| `body` \| `impact`) and set `emphasisScale` (`1.0`–`1.4`) by `"w<ms>"` (`Math.round(word.start * 1000)`), pass `--caption-choreography <path>` | `ve schema caption-choreography --json`             |
| **Motion Graphics & Title Cards** | Author `scenes.json` (`Scene[]`) anchored to transcript word indices (`startWord..endWord`), pass `--scenes <path>`                                                                              | `ve schema scenes --json`                           |
| **Sound Effects (SFX)**           | Inspect available bundled/user sounds, author `sfx-plan.json` (`level` + `placements`), pass `--sfx-plan <path>`                                                                                 | `ve schema sfx-plan --json`                         |
| **Screen Focus & Redactions**     | Inspect `ve schema screen-plan --json`, author `screen-plan.json` (zooms, spotlights, PII/secret blur regions), pass `--screen-plan <path>`                                                      | `ve schema screen-plan --json`                      |
| **Logos & Icons (Iconify)**       | Search Iconify via `ve iconify <query> --json` and download SVGs via `ve iconify-fetch <id> -o icon.svg` for `scenes.json`                                                                       | `ve iconify --help`                                 |
| **Highlight Clipping**            | Pick the strongest word range from `ve transcribe --json` and pass `--clip-window <start:end>` with `--no-llm`                                                                                   | `--clip-window <start:end>`                         |
| **YouTube Chapters**              | Author `chapters.json`, pass `--chapters <path>`                                                                                                                                                 | `ChaptersFileSchema`                                |
| **Cover Image & Headline**        | Pass `--cover <path>` (`--cover-style banner \| pill`), then refine headline/frame in seconds with `ve cover <workdir> --text "..." --at <sec>`                                                  | `ve cover --help`                                   |
| **YouTube Metadata Pack**         | Write `<out>.youtube.md` (titles, description, timestamps, hashtags, tags) directly from the repaired transcript & chapters                                                                      | Markdown file                                       |

### Always pass these non-interactive flags on `produce`

- `--no-llm` (disables all internal LLM calls, including ASR repair and scene-caption reconciliation)
- `--no-open-editor` (use `--plan-only` + `bun run build:standalone --workdir <workdir> --compact -o <out.html>` when the user wants interactive standalone review without a live local server; add `--embed-video` only for small clips, and omit it for large >100 MB videos so the user streams the local file from disk)

---

## 3. CLI-Mirrored Interactive User Workflow (Uploaded Video)

When a user uploads a video directly to the AI agent instead of running the terminal wizard (`produce-wizard.ts` / `ProduceWizardApp.tsx`), load [`.agents/skills/produce-video/SKILL.md`](../.agents/skills/produce-video/SKILL.md) and mirror the CLI's exact decision flow so you ask the right questions at the right time.

### Step 0: Acquire & Inspect the Video First (Pre-Flight)

1. **Acquire the video (direct upload first, remote URL fallback)**: If no video is attached yet—or the user hits an upload constraint (file > 2 GB, duration limit such as 5 min free / 1 hr Pro & Ultra, or upload storage quota)—ask for the video first via your **interactive user input tool** (`ask_question` when available). Offer direct upload as the default and a **direct remote media URL** (e.g., presigned S3/R2 or direct `.mp4` link; warn that login-walled or HTML share pages won't download cleanly) as the fallback. When given a remote URL, download it once to a local file in the sandbox before running `ffprobe`, `ffmpeg`, `ve transcribe`, or `ve produce`.
2. **Metadata (`ffprobe`)**: Before asking editing questions, check resolution, aspect ratio (`16:9` vs `9:16`), duration, FPS, and whether an audio stream (or second uploaded audio file) is present. Never inspect raw >100 MB video binaries directly with a file viewer.
3. **Visual Sample (`ffmpeg` + `view_file`)**: Extract 2–3 representative frames (`ffmpeg -ss <t> -i <input> -frames:v 1 frame.jpg`) to see whether it is a talking-head, screen recording, or mixed; whether burned-in text already exists (`--source-is-edited`); and whether visible terminals/secrets/PII suggest `--redact` or `--screen-plan` zooms.

### Step 1: Full Interactive CLI-Parity Intake (Show All Options)

Use what you observed in Step 0 to summarize the media and highlight recommended defaults—**without hiding or skipping CLI wizard options**. Always use your **interactive user input tool** (`ask_question` when available) so the user sees and can select from every CLI wizard step and category (batched cleanly into up to 3 questions per call, using multi-select for optional extras), mirroring the exact interactive CLI experience (`produce-wizard.ts` / `produce-wizard-options.ts` / `produce-wizard-state.ts`, omitting only `--llm` since the agent is the LLM, and gating `graphicsClip`, `sfx`, and `screenTaste` on Graphics = Yes):

0. **Audio Workflow** (when the video has an audio stream and no separate audio was already attached):
   - `Use video as-is` **[default]**
   - `Separate audio → enhance externally → recombine` (`ve separate` / `ve combine`)
   - `I already have enhanced audio ready` (`ve combine`)
   - `Sync external mic audio automatically (GCC-PHAT)` (`ve sync`)
1. **Shape / Aspect Ratio** (`--aspect`):
   - `9:16` — Vertical (Shorts, Reels, TikTok) **[default]**
   - `16:9` — Landscape (YouTube 1920x1080)
   - `original` — Keep source aspect ratio
2. **Resolution** (`--resolution`):
   - `1080` — 1080p Full HD **[default]**
   - `auto` — Match source resolution (up to 4K)
   - `2160` — 4K Ultra HD (YouTube)
   - `1440` — 1440p QHD
   - `720` — 720p HD (faster render)
3. **Cut / Cleanup Level** (`--cleanup`):
   - `standard` — Balanced pause tightening + filler removal (`um`, `uh`) **[default]**
   - `exact` — No cuts at all
   - `light` — Trim long pauses only (`>= 1.2s`), keep fillers
   - `aggressive` — Tighter pacing (`>= 0.5s` pauses)
   - `tight` — Reel pacing (`>= 0.3s` pauses, tight hesitations)
4. **Graphics & Creative Intent** (replaces `--produce` + `--intent` via agent-authored `--scenes`):
   - **Captions & cuts only** **[default]**
   - **Yes, add title cards & motion graphics** → If chosen, ask: _"What's the video about / what style or key points should the graphics highlight?"_
5. **Transcription Engine** _(ask via interactive choice)_:
   - **Remote with Groq Whisper** (`--groq`) — fast cloud transcription (auto-chunked for >24 MB recordings)
   - **Local transcription** (omit `--groq`, uses `whisper-cli`) — offline, stays on machine
6. **Optional Extras** (offer as a categorized multi-select or brief checklist; defaults are off unless noted):
   - **Captions & Language**: `--caption-theme` (`default`, `founder`, `punch`, `boxed`, `minimal`, `creator`), choreographed captions (`caption-choreography.json`), `--no-captions`, `--whisper-language` / `--whisper-translate`, `--speaker`, `--dictionary`, `--blooper-marker`
   - **Look & Framing**: `--source-fit contain`, `--color-grade` (`talking-head`, `teal-orange`, `filmic-fade`, `cwa`, `punchy`, `mono`, or `.cube` LUT), `--no-jump-cuts`, `--no-zoom`, `--subject-tracking`, `--source-is-edited`
   - **Audio & SFX**: `--audio-enhance` (`off`, `clean`, `studio`), sound effects (`sfx-plan.json`, only when graphics/editorial planning is on)
   - **Privacy & Screen**: `--screen-plan`, `--redact` / `--redact-pii` (+ `--redact-style blur|pixelate|solid` and custom `--redact-text`)
   - **Cover, Clip & YouTube**: highlight clip (`--clip-window`, only when graphics/editorial planning is on), `--cover` (+ `--cover-style banner|pill`, `--cover-in-video`), YouTube metadata & chapters, `--watermark`
7. **Launch Mode**:
   - **Render straight to final video** **[default for chat]**
   - **Preview plan first** (`--plan-only` + summary of planned cuts/captions/scenes or standalone HTML editor before rendering)

_(Batch into compact interactive prompt rounds of up to 3 questions per call, presenting all core steps, all 5 Extras categories via multi-select, and Launch Mode—then ask follow-up sub-prompts only for extras the user selected, matching `produce-wizard.ts`.)_

### Step 2: Sync / Audio Prep (Only if Separate Audio Provided)

- If the user uploaded both a video and a separate enhanced audio track:
  - `ve sync <video> <audio> -o synced.mp4` (or `ve combine <video> <audio>` if already aligned).

### Step 3: Transcribe & Inspect (`ve transcribe`)

Run the transcription engine the user selected in Step 1:

```sh
# Remote (Groq Whisper)
ve transcribe <input> --groq --json

# Local (whisper-cli)
ve transcribe <input> --json
```

- Read the emitted `workdir`, `words` (with 0-based indices and `start`/`end` in source seconds), and `cutCandidates`.

### Step 4: Agent Editorial Pass (You Are the LLM)

1. **Repair or transliterate transcript (timestamp-locked)**: Fix ASR mishearings, speaker names, `--dictionary` terms, or transliterations (e.g. Urdu → Roman Urdu) against the immutable ASR baseline `<workdir>/transcript.asr.json`. **Never remap words in flat arrays** — when one ASR token expands into multiple words (or a hallucination is dropped), flat-array remapping shifts every following word off its timestamp. Instead, anchor each edit to its exact source word index or contiguous `[startIndex..endIndex]` span using `applyTranscriptSpanEdits` from `@clipyk/core` (subdividing multi-word expansions strictly within that source token's `[start, end]` window). `ve produce --transcript` automatically preserves `transcript.asr.json` and runs `checkTranscriptSyncDrift` to flag timestamp drift.
2. **Review cuts**: Inspect `cutCandidates` and write `cuts.json` if any candidate cut should be vetoed or kept.
3. **Choreograph captions** (if requested): Run `ve schema caption-choreography --json`, then write `caption-choreography.json` using `"w" + Math.round(word.start * 1000)` keys for emphasized words (`emphasisScale` `1.0`–`1.4`) and `phrases` with `startSrcSec`, `endSrcSec`, and `role` (`hook` | `body` | `impact`).
4. **Plan graphics / SFX / screen focus / chapters** (if requested):
   - Run `ve schema scenes --json`, `ve schema sfx-plan --json`, and `ve schema screen-plan --json`.
   - For **click/tap zooms & highlights** (`screen-plan.json`), detect UI transitions (`ffmpeg -i <input> -vf "select='gt(scene,0.03)',showinfo" -f null -`), inspect frames overlaid with a fine `0.1`/`0.05` normalized grid so `rect: { x, y, w, h }` (normalized `0..1` in **source** coordinates) hugs the exact button/control, use `highlightStyle: "box"` for click targets, and anchor `[srcStart, srcEnd]` strictly to the **stationary** window (after any scroll/load settles and before the screen transitions away; verify `START | MID | END` frames on the rendered output and run `ve screen-audit <input> --screen-plan screen-plan.json --strict` before rendering).
   - For **brand logos & icons**, ALWAYS use official company/product logos from Iconify (`ve iconify <query> --json` + `ve iconify-fetch <id> -o icon.svg`) whenever available—never substitute dummy or hand-drawn approximations in `scenes.json` or custom graphics.
   - Author `scenes.json`, `sfx-plan.json`, `screen-plan.json`, and/or `chapters.json`.

### Step 5: Render & Deliver

```sh
ve produce <input> \
  --no-llm \
  --no-open-editor \
  --aspect <aspect> \
  --resolution <resolution> \
  --cleanup <cleanup> \
  --transcript <workdir>/transcript.edited.json \
  --cuts <workdir>/cuts.json \
  --caption-choreography <workdir>/caption-choreography.json \
  --scenes <workdir>/scenes.json \
  --sfx-plan <workdir>/sfx-plan.json \
  --screen-plan <workdir>/screen-plan.json \
  --chapters <workdir>/chapters.json \
  -o <out.mp4>
```

_(Include only the optional flags that apply to this run.)_

- If `--cover` was requested, present the generated `.cover.jpg` and offer quick tweaks via `ve cover <workdir> --text "..." --at <sec>`.
- Deliver the rendered `<out.mp4>` (and any `.chapters.txt` or `.youtube.md`) back to the user!

---

## 4. Mandatory Post-Render Full-Timeline Audit

Before delivering a rendered `<out.mp4>` to the user, verify **every** element on the output timeline — not just 1–2 spot-check frames. Read exact output timestamps from `<workdir>/render-props.json` (`sceneCues`, `spans`, `sourceFit`, `sourceSize`) and extract frames with `ffmpeg -y -v error -ss <t> -i <out.mp4> -frames:v 1 <frame.png>`.

| Timeline Item                    | What to Extract                                                                                                                                         | What to Check                                                                                                                                          |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Graphic cards (`sceneCues`)**  | Mid frame of every non-`plain` cue (`TitleCard`, `RuleCard`, `TechBadge`, `StrikethroughReveal`, `ValidationChecklist`, etc.)                           | Text is crisp and legible, no overlap with captions or critical UI labels, respects the fitted video box when `--source-fit contain` is active.        |
| **Screen highlights & zooms**    | `START \| MID \| END` frames for every cue in `screen-plan.json` (plus `ve screen-audit <input> --screen-plan screen-plan.json --strict` before render) | Rect hugs the exact button/control during its stationary window; no scroll drift, label slicing, or empty loading spinners.                            |
| **Framing boundaries**           | `t - 0.3s` and `t + 0.3s` for every framing-change timestamp logged by `produce` (mapped through `spans` to output time)                                | Clean edge transitions, zero solid black pillarbox bars, captions stay centered inside the content area.                                               |
| **Captions & active-word pills** | Short lines, wrapped 2-line captions, and emphasized words (`emphasisScale > 1`)                                                                        | Pill sits dead-center behind the active word (watch for multi-word tokens wrapping across rows), `MarginL`/`MarginR` stay inside the fitted video box. |
| **Cut & transcript sanity**      | `cut-check.json` summary + any doubled/stutter tokens visible in inspected frames                                                                       | `0 joins on speech`; note any remaining filler/stutter words (e.g., `"key, key,"`) so the user can decide whether to trim.                             |

If any frame fails inspection, fix the underlying JSON (`screen-plan.json`, `scenes.json`, `transcript.edited.json`) or renderer code, re-render, and re-inspect the affected frames before handing the video back.

---

## 5. Portable Studio Memory & Google Drive + Sandbox Workflow (`ve memory`)

Because cloud AI sandboxes are ephemeral across new chats, keep a portable `clipyk-studio/` folder outside the sandbox (for example, synced in Google Drive or configured via `CLIPYK_STUDIO_DIR` / `config.studioDir`):

```text
clipyk-studio/
├── taste.md                    # Distilled creator style guide (auto-loaded by `ve produce`)
├── taste.json                  # Structured preferences & override statistics
├── catalog.json                # Master index of archived videos and graphics
├── graphics/<graphic-id>/      # AI-generated graphics vault
│   ├── meta.json               # Tags, kind, prompt, aspect, source video
│   ├── preview.jpg             # Lightweight still preview for multimodal LLMs
│   ├── source/                 # Reusable .motion / diagram.json / takumi-js / Canvas script
│   └── render.mov|mp4          # Optional rendered clip (transparent alpha or MP4)
└── videos/<video-id>/
    ├── project-summary.json    # Metadata, pacing/cut ratio, scene archetype counts
    ├── style-sheet.jpg         # 4x2 keyframe contact sheet (~200 KB) for fast visual inspection
    ├── scenes.json             # Final approved scene definitions
    ├── overrides-diff.json     # Delta between AI draft and manual editor overrides
    ├── feedback.json           # Spatial review comments from the web editor
    ├── proxy.mp4               # Lightweight 480p preview (~3-10 MB) for on-demand pacing review
    └── final.mp4               # Full-quality rendered master video
```

### Two-Tier Loading Across New Chats

1. **Tier 1 — Fast Boot (every chat, <2 MB):**
   Pull/read `taste.md`, `catalog.json`, and run `ve memory context --topic "<intent>" --json` (pass `--from <dir>` to incrementally scan any local folder of previous videos and thumbnails in place). Inspect the top 1–3 matching `style-sheet.jpg` contact sheets, past thumbnails, and matching `graphics/<id>/source/` files so you immediately adopt the creator's visual taste, reuse/crop prior assets via `ve memory grab` / `ve memory crop`, and fork prior graphics.
2. **Tier 2 — On-Demand Deep Inspection:**
   When the creator asks to match the exact motion pacing or transitions of a specific past video, inspect that video's `proxy.mp4` (instead of downloading a multi-GB `final.mp4` master).
3. **End-of-Session Archive & Taste Refresh:**
   - Save reusable AI graphics (source + render + auto-preview):
     ```sh
     ve memory save-graphic <source> --render <clip.mov|mp4> --title "<title>" --tags "<csv>" --video-id "<id>"
     ```
   - Archive the finished run (writes `project-summary.json`, `overrides-diff.json`, `style-sheet.jpg`, `proxy.mp4`, and `final.mp4`):
     ```sh
     ve memory archive <workdir> --video <out.mp4> --title "<title>" --intent "<intent>" --tags "<csv>" --star
     ```
   - Refresh `taste.md` and `taste.json` from starred videos and manual editor overrides:
     ```sh
     ve memory taste --learn
     ```
   - Sync updated files back to the creator's `clipyk-studio/` Google Drive folder (syncing lightweight metadata/previews/graphics/proxies directly from the sandbox, and syncing multi-GB `final.mp4` masters locally when needed).
