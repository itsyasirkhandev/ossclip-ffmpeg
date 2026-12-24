---
name: produce-video
description: Guide a user through editing or producing a video with clipyk (`ve`) using the exact same interactive options and step-by-step intake flow as the CLI wizard, then run the deterministic `--no-llm` pipeline where the agent acts as the editorial LLM. Use whenever a user uploads a video (or video + external audio), asks to edit, cut, caption, color-grade, redact, or produce a reel/short/YouTube video, or asks to export NLE markers with clipyk.
---
# Produce Video (`clipyk` / `ve`)

Mirror the full `clipyk` interactive CLI wizard (`produce-wizard.ts` / `produce-wizard-options.ts` / `produce-wizard-state.ts`) in plain, creator-friendly language so the user sees **every** interactive CLI option via structured choice prompts—then execute the deterministic `--no-llm` pipeline where you act as the editorial LLM.

## Step 0: Acquire the Video & Run Silent Pre-Flight Inspection

### 0a. Acquire the Source Video (Direct Upload First, Remote URL Fallback)

If the user has **not** provided a video yet—or hits an upload constraint (for example, a file over **2 GB**, a duration cap such as 5 min free / 1 hr Pro & Ultra, or a chat upload storage limit)—ask for the video first using your **interactive user input tool** (`ask_question` with clickable choices, falling back to a brief prompt only if unavailable):

- **Default:** Upload the video directly (most platforms support videos well above 100 MB, e.g., up to 2 GB).
- **Large-video / constraint fallback:** Provide a **direct remote media URL** (such as a presigned S3/R2 URL or direct `.mp4` link). Note that login-walled or HTML share pages (private Google Drive, Dropbox, or Loom pages) won't download cleanly without a direct media URL.
- **Download once to disk:** When the user supplies a remote URL, download it once to a local working file in the sandbox before running `ffprobe`, `ffmpeg`, `ve transcribe`, or `ve produce` so downstream steps read from disk instead of re-streaming.

### 0a-studio. Load Creator Studio Memory (If Available)

Before finalizing defaults or designing scenes/graphics, check whether the user has a portable `clipyk-studio/` folder (in Google Drive, `CLIPYK_STUDIO_DIR`, or `~/.clipyk/studio`):

- Run `ve memory context --topic "<user intent>" --json` (passing `--studio <dir>` if synced from Google Drive into the sandbox).
- Read `taste.md` and inspect matching `style-sheet.jpg` contact sheets (plus `proxy.mp4` only if the user asks to match a specific past video's pacing/motion).
- Check `graphics` in the context pack so you reuse or fork existing `.motion`, isometric diagram, or `takumi`/Canvas sources instead of rebuilding recurring graphics from scratch.

### 0b. Silent Pre-Flight Inspection (Annotate Smart Defaults, Never Hide Options)

Once the video is on disk, inspect it silently in the sandbox before presenting the wizard options (never inspect raw >100 MB videos directly with a binary file viewer—always use `ffprobe` + extracted JPEG frames):

1. **Metadata (`ffprobe`)**: Check resolution, aspect ratio (`16:9` vs `9:16`), duration, FPS, and audio streams (and whether a separate audio file was also uploaded).
2. **Visual sample (`ffmpeg` + image inspection)**: Extract 2–3 representative frames (`ffmpeg -ss <t> -i <input> -frames:v 1 frame.jpg`) to identify talking-head vs. screen recording, existing burned-in text, visible sensitive content, source resolution, and clip length so you can summarize what you detected and recommend defaults—while still showing the full CLI wizard options below.

## Step 1: Full Interactive CLI-Parity Intake (Show All Options)

Open with a **1-line summary** of what you detected (for example: *"I see a 3m 40s 16:9 4K screen recording with mic audio"*).

- **Always use the interactive user input tool** (`ask_question` with clickable single-select and multi-select options) so the user can pick every option without typing long replies. Batch 2–3 questions per call (respecting tool limits such as max 5 options per question) so every CLI wizard step and category is presented cleanly without skipping or hiding options. Fall back to a compact numbered list only if no interactive input tool is available.
- **Show all CLI options**: Present every step and every agent-applicable option from the interactive CLI wizard (only omitting `--llm` and `--agent` since you are already the coding agent acting as the LLM, and gating `graphicsClip`, `sfx`, and `screenTaste` on Graphics = Yes just like `extrasFor()` in `produce-wizard-options.ts`).
- **Translate every flag into a creator outcome** and mark your recommended default where helpful.

### Stage 1 — Audio Workflow, Shape, Resolution, Pacing, Graphics & Transcription

Present all core CLI wizard steps (split across 2 compact interactive prompt rounds of up to 3 questions each):

1. **Audio Workflow** *(when the video has an audio stream and no separate audio is already attached, matching `maybeAudioWorkflow`)*:
   - `Use video as-is` — no separation **[default]**
   - `Separate audio → enhance externally → recombine` (`ve separate` / `ve combine`)
   - `I already have enhanced audio ready` (`ve combine`)
   - `Sync external mic audio automatically (GCC-PHAT)` (`ve sync`)
2. **Output Shape / Aspect Ratio** (`--aspect`):
   - `Vertical 9:16` — Shorts, Reels, TikTok **[default]**
   - `Landscape 16:9` — YouTube 1920x1080
   - `Original` — Keep source aspect ratio
3. **Resolution** (`--resolution`, accepts `1080` or `1080p`):
   - `1080` (`1080p`) — Full HD **[default]**
   - `auto` — Preserve source resolution up to 4K
   - `2160` (`2160p`) — Ultra HD for YouTube
   - `1440` (`1440p`) — QHD
   - `720` (`720p`) — HD (faster render)
4. **Pacing & Cuts** (`--cleanup`):
   - `exact` — No cuts at all
   - `light` — Trim long pauses only (`>= 1.2s`)
   - `standard` — Recommended balance (pause tightening + filler removal) **[default]**
   - `aggressive` — Tighter pacing (`>= 0.5s` pauses)
   - `tight` — For reels: closes short hesitations too (`>= 0.3s`)
5. **Graphics & Creative Intent** (`--scenes`):
   - `No, keep it fast` — Captions and cuts only **[default]**
   - `Yes, plan graphics` — Title cards and motion overlays *(if chosen, ask for creative intent: what the video is about / key points to highlight)*
6. **Transcription Engine**:
   - **Remote with Groq Whisper** (`--groq`) — fast cloud transcription (auto-chunked for >24 MB recordings; requires `GROQ_API_KEY` / `CLIPYK_WHISPER_API_KEY`)
   - **Local transcription** (omit `--groq`, uses `whisper-cli`) — offline, stays on machine *(if chosen, offer local model & language follow-up: `base.en`, `small.en` [default], `medium.en`, curated fine-tunes like `medium-urdu`, or custom path + `--whisper-language`)*

### Stage 2 — All Optional Extras (Full CLI Categories via Multi-Select) + Launch Mode

Present **all 5 agent-applicable Extras categories** from `produce-wizard-options.ts` using multi-select interactive prompts (plus a quick *"None / keep defaults"* option in each group if needed), followed by **Launch Mode**:

1. **Captions & Language**:
   - Pick a caption theme (`--caption-theme`: `default`, `founder`, `punch`, `boxed`, `minimal`, `creator`) and optional brand color (`--accent <hex|name>`, e.g. `--accent purple` or `--accent #A855F7`)
   - Choreograph captions into semantic phrases (`--caption-choreography`)
   - Turn burned-in captions off (`--no-captions`)
   - Translate speech into English captions (`--whisper-translate`)
   - Say who is on camera (`--speaker`)
   - Add custom terms/brand names for accurate spelling (`--dictionary`)
   - Cut flubbed takes on a spoken word (`--blooper-marker`)
2. **Look & Framing**:
   - Show the whole frame instead of cropping (`--source-fit contain` — pre-recommended for landscape sources targeting `9:16`)
   - Apply a color grade preset or `.cube` LUT (`--color-grade`: `talking-head`, `teal-orange`, `filmic-fade`, `cwa`, `punchy`, `mono`, or custom `.cube` LUT)
   - No punch-in zooms at cuts (`--no-jump-cuts` — pre-recommended for landscape sources)
   - Static camera / disable all auto zoom & idle push (`--no-zoom`)
   - Track subject per span: face vs screen (`--subject-tracking`)
   - Source already has burned-in text (`--source-is-edited`)
3. **Audio & SFX**:
   - Enhance speech audio (`--audio-enhance`: `off`, `clean`, `studio`)
   - Add sound effects (`--sfx-plan`: `subtle`, `normal`, `meme`) *(only shown when Graphics = Yes, matching `extrasFor()`)*
4. **Privacy & Screen**:
   - AI screen director: zoom, spotlight highlights & contextual PII blur (`--screen-plan`, optional taste guide) *(only shown when Graphics = Yes, matching `extrasFor()`)*
   - Blur exposed API keys & tokens (`--redact`)
   - Blur personal identifiable data: emails, phones, IPs, cards, usernames (`--redact-pii`)
5. **Cover, Clip & YouTube**:
   - Only the strongest N seconds of a long take (`--clip-window`) *(only shown when Graphics = Yes, matching `extrasFor()`)*
   - Generate a cover image file (`--cover`, layout style `banner` | `pill`)
   - Overlay cover image on opening frames (`--cover-in-video`)
   - YouTube pack: SEO metadata + thumbnail/chapters (`<out>.youtube.md` + `chapters.json`)
   - Credit the tool with a small "made with clipyk" (`--watermark`)
6. **Launch / Delivery Mode** *(matching `REVIEW_OPTIONS`)*:
   - `Review the cut first` — preview plan / standalone interactive web editor before rendering (`--plan-only` + `bun run build:standalone --workdir <workdir> -o editor.html`; omit `--embed-video` for large >100 MB videos so users stream the local file from disk instead of bloating the HTML)
   - `Render now` — straight to a finished MP4 file **[default for chat]**

### Stage 3 — Follow-Up Prompts (Only for Extras Selected in Stage 2)

Mirror `produce-wizard.ts`'s follow-up prompts for any selected extra that needs a sub-choice or value:

- **Caption theme** → `default` | `founder` | `punch` | `boxed` | `minimal` | `creator`
- **Color grade** → `talking-head` | `teal-orange` | `filmic-fade` | `cwa` | `punchy` | `mono` | custom `.cube` LUT
- **Speech audio enhancement** → `off` | `clean` | `studio`
- **Sound design (`--sfx-plan`)** → `subtle` | `normal` | `meme`
- **Redaction (`--redact` / `--redact-pii`)** → style (`blur` | `pixelate` | `solid`) + optional comma-separated literal text (`--redact-text`)
- **Cover image (`--cover`)** → layout style (`banner` | `pill`)
- **Highlight clip (`--clip-window`)** → transcript word-index range `startWord:endWord` (e.g. `0:195`)
- **YouTube pack** → optional channel audience, portrait photo path, and thumbnail brief
- **Text extras** → `--speaker`, `--dictionary` (comma-separated terms), `--blooper-marker` word, or `--whisper-language` (including Urdu → Roman Urdu transliteration if desired)

### Anti-Confusion Guardrails

- **Never ask about `--llm` provider** when operating in agent `--no-llm` mode—you are the LLM.
- **Never offer mutually exclusive or inert options**: Omit `graphicsClip`, `sfx`, and `screenTaste` when Graphics = No (matching `extrasFor()` in `produce-wizard-options.ts`).
- **Route specialized graphics to sibling skills**:
  - Bespoke animated benchmark charts, milestone timelines, or custom Canvas animations → read `.agents/skills/custom-video-graphics/SKILL.md`.
  - 3D isometric system/architecture story diagrams (`ve diagram`) → read `.agents/skills/isometric-story-diagram/SKILL.md`.

## Step 2: Execute the Deterministic `--no-llm` Pipeline

1. **Audio prep (if separate audio provided or requested in Audio Workflow)**:
   - `ve sync <video> <audio> -o synced.mp4` (or `ve combine <video> <audio>` if already frame-aligned; `ve separate <video>` if enhancing externally first).
2. **Transcribe & inspect** *(match the user's Stage 1 choice)*:
   - Remote Groq: `ve transcribe <input> --groq --json`
   - Local (`whisper-cli`): `ve transcribe <input> --json` (pass `--whisper-model` if chosen)
   - *(Add `--whisper-language` / `--whisper-translate` as chosen.)*
3. **Agent editorial pass (you are the LLM)**:
   - **Transcript repair / transliteration**: Anchor edits to `<workdir>/transcript.asr.json` using timestamp-locked span edits (`applyTranscriptSpanEdits` from `@clipyk/core`) so downstream word timestamps never drift.
   - **Cuts**: Review `cutCandidates` and write `cuts.json` if any cuts should be vetoed or kept.
   - **Captions / Graphics / SFX / Screen Plan / Chapters**: Inspect schemas first (`ve schema all --json` or individual topics: `scenes`, `caption-choreography`, `caption-themes`, `theme`, `sfx-plan`, `screen-plan`, `cuts`, `chapters`, `transcribe`) and fetch real brand logos via `ve iconify` + `ve iconify-fetch` (bare filenames beside the input video auto-stage into `side-images/` for both `ScreenshotFrame.src` and `TechBadge.logoUrl`). Validate screen cues with `ve screen-audit <input> --screen-plan screen-plan.json --strict`.
   - **Graphic copy anti-slop rule**: Mirror the speaker's exact words and numbers on every card. Omit optional `TitleCard.sub` taglines unless they state a concrete fact spoken in the take, avoid generic slogan verbs ("bringing", "unlock", "elevate", "mission"), and resolve every `⚠ grounding:` warning before delivering the final render.
4. **Render & deliver**:
   ```sh
   ve produce <input>      --no-llm      --no-open-editor      --aspect <aspect>      --resolution <resolution>      --cleanup <cleanup>      -o <out.mp4>
   ```
   *(Pass only the flags and agent-authored JSON files chosen for this run: `--transcript`, `--cuts`, `--caption-choreography`, `--scenes`, `--sfx-plan`, `--screen-plan`, `--chapters`, `--clip-window`, `--caption-theme`, `--no-captions`, `--audio-enhance`, `--color-grade`, `--source-fit`, `--no-jump-cuts`, `--no-zoom`, `--subject-tracking`, `--source-is-edited`, `--redact`, `--redact-pii`, `--redact-style`, `--redact-text`, `--cover`, `--cover-style`, `--cover-in-video`, `--watermark`, `--speaker`, `--dictionary`, `--blooper-marker`.)*

## Step 3: Mandatory Post-Render Full-Timeline Audit (Before Delivering)

Never deliver an edited video after checking only 1–2 sample frames. Inspect every element added to the output timeline from `<workdir>/render-props.json` against the rendered `<out.mp4>`:

1. **Every graphic card (`sceneCues` where `layout !== "plain"`)**: Extract a mid-animation frame (plus start/end if crowded) for **every** card (`TitleCard`, `RuleCard`, `TechBadge`, `StrikethroughReveal`, `ValidationChecklist`, etc.). Confirm legibility, zero overlap with UI chrome or captions, and that cards stay inside the fitted video box when `--source-fit contain` is active.
2. **Every screen highlight & zoom (`screen-plan.json`)**: Extract `START | MID | END` frames on the rendered output for every focus cue. Verify boxes hug the exact button/field with no drift, scroll smear, or empty loading spinners.
3. **Every framing-change boundary**: If `produce` logged framing/letterbox segment boundaries, map them from source time through `spans` to output time and extract `before` (`-0.3s`) and `after` (`+0.3s`) frames. Confirm no black pillarbox borders or clipped edges.
4. **Caption pill & margin check**: Spot-check wrapped multi-word captions, emphasized words (`emphasisScale > 1`), and `contain`-fit lines to confirm highlight pills sit directly behind their active word and stay inside horizontal safe margins.
5. **Quick transcript sanity check**: Flag any visible duplicate/stutter words (`"key, key,"`) or clipped speech joins noted in `cut-check.json`.

Fix any defect found, re-render, and re-verify the affected frames before handing `<out.mp4>` to the user.

## Step 4: Archive to Studio Memory & Refresh Taste

Once the user approves `<out.mp4>` (and any `overrides.json` / resolved `feedback.json` edits):

1. Save any reusable AI-generated graphics (source + rendered clip) into the vault:
   ```sh
   ve memory save-graphic <source> --render <clip> --title "<title>" --tags "<csv>" --video-id "<id>"
   ```
2. Archive the workdir, 4x2 `style-sheet.jpg`, lightweight 480p `proxy.mp4`, and optional final render:
   ```sh
   ve memory archive <workdir> --video <out.mp4> --title "<title>" --intent "<intent>" --tags "<csv>" [--star]
   ```
3. Recompute `taste.md` and `taste.json` from starred videos and manual overrides:
   ```sh
   ve memory taste --learn
   ```
4. Sync updated studio files back to the user's persistent `clipyk-studio/` folder (e.g. Google Drive) so future chats inherit the new style rules and assets automatically.

See [`references/agent-workflow.md`](./references/agent-workflow.md) for full schema tables, audit commands, and sandbox setup notes (`bash ./scripts/agent-setup.sh` when working inside the `clipyk` repo).


## High-Retention Shorts Layouts & Components
- Prefer **`graphic-top`** (top 56% full-bleed graphic, bottom 44% speaker, seam captions) or **`speaker-card`** (top graphic + centered rounded bottom speaker card) for vertical `9:16` Shorts so YouTube/Reels bottom UI never covers graphics.
- Use **`behind-speaker`** for hero moments (`IdeWalkthrough`, `KineticHeadline`, `PodiumCompare`, `RadialGauge`) — `clipyk` runs local cached RVM person matting automatically when `~/.clipyk/models/rvm_mobilenetv3_fp32.onnx` is present.
- Available developer proof components: `SocialPostCard`, `BrowserDocCard`, `RadialGauge`, `PodiumCompare`, `IdeWalkthrough`, `LinkedVideoCard`, `KineticHeadline`, `FeatureMatrix`, and grouped multi-series `MetricChart` (`chartType: "grouped-bar"`).
