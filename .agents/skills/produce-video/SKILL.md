---
name: produce-video
description: Guide a user through editing or producing a video with clipyk (`ve`) using the same progressive, confusion-free intake flow as the CLI wizard, then run the deterministic `--no-llm` pipeline where the agent acts as the editorial LLM. Use whenever a user uploads a video (or video + external audio), asks to edit, cut, caption, color-grade, redact, or produce a reel/short/YouTube video, or asks to export NLE markers with clipyk.
---
# Produce Video (`clipyk` / `ve`)

Mirror the `clipyk` CLI wizard in plain, creator-friendly language so the user never gets overwhelmed by raw flags or redundant questions—then execute the deterministic `--no-llm` pipeline where you act as the editorial LLM.

## Step 0: Acquire the Video & Run Silent Pre-Flight Inspection

### 0a. Acquire the Source Video (Direct Upload First, Remote URL Fallback)

If the user has **not** provided a video yet—or hits an upload constraint (for example, a file over **2 GB**, a duration cap such as 5 min free / 1 hr Pro & Ultra, or a chat upload storage limit)—ask for the video first using your **interactive user input tool** (`ask_question` with clickable choices, falling back to a brief prompt only if unavailable):

- **Default:** Upload the video directly (most platforms support videos well above 100 MB, e.g., up to 2 GB).
- **Large-video / constraint fallback:** Provide a **direct remote media URL** (such as a presigned S3/R2 URL or direct `.mp4` link). Note that login-walled or HTML share pages (private Google Drive, Dropbox, or Loom pages) won't download cleanly without a direct media URL.
- **Download once to disk:** When the user supplies a remote URL, download it once to a local working file in the sandbox before running `ffprobe`, `ffmpeg`, `ve transcribe`, or `ve produce` so downstream steps read from disk instead of re-streaming.

### 0b. Silent Pre-Flight Inspection (Never Ask What You Can Detect)

Once the video is on disk, inspect it silently in the sandbox before asking any editing questions (never inspect raw >100 MB videos directly with a binary file viewer—always use `ffprobe` + extracted JPEG frames):

1. **Metadata (`ffprobe`)**: Check resolution, aspect ratio (`16:9` vs `9:16`), duration, FPS, and audio streams (and whether a separate audio file was also uploaded).
2. **Visual sample (`ffmpeg` + image inspection)**: Extract 2–3 representative frames (`ffmpeg -ss <t> -i <input> -frames:v 1 frame.jpg`) to identify:
   - **Content type**: Talking-head, screen recording, or mixed.
   - **Existing burned-in text**: Already-edited reel → auto-set `--source-is-edited`.
   - **Visible sensitive content**: Terminals, dashboards, emails, or API keys → proactively offer screen zooms/spotlights (`--screen-plan`) and redaction (`--redact` / `--redact-pii`).
   - **Source resolution**: If `> 1080p` (e.g., 1440p or 4K/2160p), offer preserving resolution (`auto` / `2160`) instead of silently downscaling to `1080`.
   - **Long take (`> 2–3 min`)**: Proactively offer extracting a highlight clip (`--clip-window`) vs. editing the full video.
   - **Separate audio uploaded**: Plan `ve sync <video> <audio>` (GCC-PHAT auto-align) automatically—do not ask whether to separate/recombine.

## Step 1: Progressive Intake Questions (Plain Language, 2 Stages Max)

Open with a **1-line summary** of what you detected (for example: *"I see a 3m 40s 16:9 4K screen recording with mic audio"*).

- **Always prefer structured choice prompts** (e.g., `ask_question` with clickable options and multi-select for extras) so the user doesn't have to type out a long text reply. Fall back to a compact numbered list only if no structured question tool is available.
- **Translate every flag into a creator outcome**: Ask *"Show the full screen over a backdrop instead of cropping?"* rather than *"Use `--source-fit contain`?"*.
- **Provide a fast escape hatch**: Always let the user accept your recommended smart defaults in one click.

### Stage 1 — Core Production Brief (Ask 3–4 essentials together)

1. **Output Shape** (`--aspect`):
   - `9:16` Vertical (Shorts, Reels, TikTok) **[default for short-form]**
   - `16:9` Landscape (YouTube)
   - `original` Keep source aspect ratio
   *(Only ask **Resolution** (`1080`, `auto`, `2160`/4K, `1440`, `720`) if the source is >1080p or the user asks for a smaller/faster draft.)*
2. **Pacing & Cuts** (`--cleanup`):
   - `standard` — Balanced pause tightening + filler removal (`um`, `uh`) **[default]**
   - `tight` — Fast Reel pacing (closes short hesitations too)
   - `light` — Trim long pauses only (`>= 1.2s`), keep fillers
   - `exact` — Keep every frame, no cuts
   *(If the source is `> 2–3 min`, also offer: **"Extract the strongest ~60s highlight clip instead of the full video"** → `--clip-window`.)*
3. **Captions & Graphics**:
   - **Captions**: `founder` (clean SaaS), `punch` (high-contrast pill), `minimal` (editorial), `creator` (word-by-word glow), `boxed`, or `off` (`--no-captions`) — plus optional AI phrase emphasis (`--caption-choreography`).
   - **Motion Graphics**: *Captions & cuts only (fast)* vs. *Add title cards, icons & motion graphics* (`--scenes`). If chosen, ask one short follow-up: **"What's the video about or what key points should the graphics highlight?"**
4. **Transcription** *(ask via interactive choice)*:
   - **Remote with Groq Whisper** (`--groq`) — fast cloud transcription (auto-chunked for >24 MB recordings; requires `GROQ_API_KEY` / `CLIPYK_WHISPER_API_KEY`)
   - **Local transcription** (omit `--groq`, uses `whisper-cli`) — offline, stays on machine

### Stage 2 — Tailored Polish & Extras (Multi-Select, Filtered to What Applies)

Only show options that make sense for the detected video and Stage 1 answers:

- **Audio & SFX**:
  - Speech cleanup (`--audio-enhance`): `clean` (denoise/de-rumble) or `studio` (denoise + de-ess + presence boost).
  - Sound effects (`--sfx-plan`: `subtle` / `normal` / `meme`) — **only offer when graphics/editorial planning is on**.
- **Look & Framing**:
  - Color grade (`--color-grade`): `talking-head`, `teal-orange`, `filmic-fade`, `cwa`, `punchy`, `mono`, or a user `.cube` LUT.
  - Framing: Show full frame over backdrop (`--source-fit contain` — default ON for landscape screen recordings targeting `9:16`), static camera (`--no-zoom`), or disable cut punch-ins (`--no-jump-cuts`).
- **Language & Accuracy**:
  - Non-English speech: Transcription language (`--whisper-language`), Urdu → Roman Urdu transliteration, or translate speech into English captions (`--whisper-translate`).
  - Speaker & terms (`--speaker`, `--dictionary`): Names/brand spellings to get right.
  - Blooper marker (`--blooper-marker`): Spoken word (e.g., `blooper`) that cuts a flubbed take.
- **Screen & Privacy** *(only show when a screen recording or terminal/browser is detected)*:
  - Smart screen zooms & click spotlights (`--screen-plan`).
  - Blur API keys/secrets (`--redact`) or PII (`--redact-pii`), plus style (`blur` | `pixelate` | `solid`) and any custom strings to hide (`--redact-text`).
- **Cover, YouTube & Delivery**:
  - Cover image (`--cover`, style `banner` | `pill`, optional frame-1 overlay `--cover-in-video`).
  - YouTube pack (`<out>.youtube.md` titles/description/tags + `chapters.json`).
  - Watermark (`--watermark`).
  - **Delivery mode**: Render final MP4 directly **[default for chat]** vs. preview plan / standalone interactive web editor first (`--plan-only` + `bun run build:standalone --workdir <workdir> -o editor.html`; omit `--embed-video` for large >100 MB videos so users stream the local file from disk instead of bloating the HTML).

### Anti-Confusion Guardrails

- **Never ask about `--llm` provider** when operating in agent `--no-llm` mode—you are the LLM.
- **Never offer mutually exclusive or inert options**: Omit SFX and highlight-clipping when editorial planning/graphics is off (matching `extrasFor()` in `produce-wizard-options.ts`).
- **Route specialized graphics to sibling skills**:
  - Bespoke animated benchmark charts, milestone timelines, or custom Canvas animations → read `.agents/skills/custom-video-graphics/SKILL.md`.
  - 3D isometric system/architecture story diagrams (`ve diagram`) → read `.agents/skills/isometric-story-diagram/SKILL.md`.

## Step 2: Execute the Deterministic `--no-llm` Pipeline

1. **Audio prep (if separate audio provided)**:
   - `ve sync <video> <audio> -o synced.mp4` (or `ve combine <video> <audio>` if already frame-aligned).
2. **Transcribe & inspect** *(match the user's Stage 1 choice)*:
   - Remote Groq: `ve transcribe <input> --groq --json`
   - Local (`whisper-cli`): `ve transcribe <input> --json`
   - *(Add `--whisper-language` / `--whisper-translate` as chosen.)*
3. **Agent editorial pass (you are the LLM)**:
   - **Transcript repair / transliteration**: Anchor edits to `<workdir>/transcript.asr.json` using timestamp-locked span edits (`applyTranscriptSpanEdits` from `@clipyk/core`) so downstream word timestamps never drift.
   - **Cuts**: Review `cutCandidates` and write `cuts.json` if any cuts should be vetoed or kept.
   - **Captions / Graphics / SFX / Screen Plan / Chapters**: Inspect schemas first (`ve schema scenes|caption-choreography|sfx-plan|screen-plan --json`) and fetch real brand logos via `ve iconify` + `ve iconify-fetch`. Validate screen cues with `ve screen-audit <input> --screen-plan screen-plan.json --strict`.
4. **Render & deliver**:
   ```sh
   ve produce <input> \
     --no-llm \
     --no-open-editor \
     --aspect <aspect> \
     --resolution <resolution> \
     --cleanup <cleanup> \
     -o <out.mp4>
   ```
   *(Pass only the flags and agent-authored JSON files chosen for this run: `--transcript`, `--cuts`, `--caption-choreography`, `--scenes`, `--sfx-plan`, `--screen-plan`, `--chapters`, `--clip-window`, `--caption-theme`, `--audio-enhance`, `--color-grade`, `--source-fit`, `--no-jump-cuts`, `--no-zoom`, `--redact`, `--redact-pii`, `--redact-style`, `--redact-text`, `--cover`, `--cover-style`, `--cover-in-video`, `--watermark`, `--speaker`, `--dictionary`, `--blooper-marker`.)*

## Step 3: Mandatory Post-Render Full-Timeline Audit (Before Delivering)

Never deliver an edited video after checking only 1–2 sample frames. Inspect every element added to the output timeline from `<workdir>/render-props.json` against the rendered `<out.mp4>`:

1. **Every graphic card (`sceneCues` where `layout !== "plain"`)**: Extract a mid-animation frame (plus start/end if crowded) for **every** card (`TitleCard`, `RuleCard`, `TechBadge`, `StrikethroughReveal`, `ValidationChecklist`, etc.). Confirm legibility, zero overlap with UI chrome or captions, and that cards stay inside the fitted video box when `--source-fit contain` is active.
2. **Every screen highlight & zoom (`screen-plan.json`)**: Extract `START | MID | END` frames on the rendered output for every focus cue. Verify boxes hug the exact button/field with no drift, scroll smear, or empty loading spinners.
3. **Every framing-change boundary**: If `produce` logged framing/letterbox segment boundaries, map them from source time through `spans` to output time and extract `before` (`-0.3s`) and `after` (`+0.3s`) frames. Confirm no black pillarbox borders or clipped edges.
4. **Caption pill & margin check**: Spot-check wrapped multi-word captions, emphasized words (`emphasisScale > 1`), and `contain`-fit lines to confirm highlight pills sit directly behind their active word and stay inside horizontal safe margins.
5. **Quick transcript sanity check**: Flag any visible duplicate/stutter words (`"key, key,"`) or clipped speech joins noted in `cut-check.json`.

Fix any defect found, re-render, and re-verify the affected frames before handing `<out.mp4>` to the user.

See [`docs/agent-workflow.md`](../../../docs/agent-workflow.md) for full schema tables, audit commands, and sandbox setup (`bash ./scripts/agent-setup.sh`).
