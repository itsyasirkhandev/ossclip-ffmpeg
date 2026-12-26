# Working in this repo

## Commands

Requires Bun `>= 1.5` (pinned to `bun@1.5.0` via `packageManager` in `package.json`).

```sh
bun run test                # bun test --parallel across the workspace — must be green before anything ships
bun run typecheck           # bun check across every package, in parallel
bun run lint                # vp lint across the workspace (0 warnings)
bun run format              # vp fmt . (CI runs vp fmt --check on PR-changed files; check locally with bun run format:check)
bun run check               # Vite+ format, lint, and checks
bun run check:sync          # cross-codebase sync check (CLI docs, scene parity, standalone editor routes)
bun run build               # builds the editor page via Vite+ (vite-plus)
bun run check:fallow:audit  # dead code, duplication, and complexity audit on changed files
bun run check:react:changed # React Doctor check on changed files
bun run fixture             # generates a synthetic test video
bun run ve --help           # run the `ve` CLI from source (alias: `bun run clipyk`)
```

## AI Agent Video Editing Workflow (`ve`)

First-time sandbox setup: run `bash ./scripts/agent-setup.sh` (or `bun run setup:agent`) to install dependencies cleanly, install `~/.local/bin/ve` & `~/.local/bin/clipyk` wrappers, and run `ve doctor`.

- **Video Production Intake & Workflow Skill:** Whenever a user uploads a video or asks to edit/produce a video, read [`.agents/skills/produce-video/SKILL.md`](./.agents/skills/produce-video/SKILL.md) first so you acquire the video (defaulting to direct upload and asking for a direct remote URL via the interactive user input tool if upload constraints apply), inspect the media silently, and present **all** interactive CLI wizard options (Audio Workflow, Shape, Resolution, Pacing/Cuts, Graphics, Groq vs. Local Transcription, all 5 Extras categories, and Launch Mode) via the interactive user input tool.
- Read [`docs/agent-workflow.md`](./docs/agent-workflow.md) for the complete `--no-llm` agent-as-the-LLM guide, coding-CLI `--agent [auto|antigravity|claude-code|codex|gemini-cli]` handoff mode, and flag/schema mapping. Read [`docs/cli-commands.md`](./docs/cli-commands.md) for full flag reference.

The CLI handles every **deterministic** media step with zero internal LLM calls (`--no-llm`), while the AI agent handles **editorial taste**:

0. **Load & Persist Creator Studio Memory (CLI + Portable/Google Drive Folder):**
   - Before planning edits or graphics, run `ve memory context --topic "<intent>" --json` (point `--studio <dir>` or `CLIPYK_STUDIO_DIR` at the user's synced `clipyk-studio/` folder, e.g., Google Drive, or pass `--from <dir>` to incrementally scan a local folder of previous videos and thumbnails). Inspect `taste.md`, matching `style-sheet.jpg` contact sheets, and indexed thumbnails (and use `ve memory grab` / `ve memory crop` to extract reusable frames, clips, or thumbnail crops on demand) so you match the creator's brand taste without recycling old graphic templates for new topics.
   - After rendering a video or creating reusable AI graphics, save graphics via `ve memory save-graphic <source> --render <clip> --tags <csv>` and archive the run via `ve memory archive <workdir> --video <out.mp4> --title "<title>" --intent "<intent>" --tags <csv>` (add `--star` for favorite reference videos), then refresh taste with `ve memory taste --learn`.
1. **Sync & Master (CLI):**
   - `ve sync <video> <audio> [-o synced.mp4]` — GCC-PHAT cross-correlation audio-video sync + mux.
   - `ve audio <input> --preset studio [-o clean.mp4]` — deterministic denoise, EQ, de-ess, and EBU R128 loudness normalization.
2. **Transcribe & Analyze (CLI):**
   - Let the user choose between remote Groq Whisper (`ve transcribe <input> --groq --json`, requires `GROQ_API_KEY` / `CLIPYK_WHISPER_API_KEY`, auto-chunked for >24 MB recordings) and local transcription (`ve transcribe <input> --json` via `whisper-cli`), emitting `workdir`, indexed `words`, and mechanical `cutCandidates`.
3. **Editorial Plan (Agent):**
   - Repair or transliterate ASR words against `<workdir>/transcript.asr.json` using timestamp-locked per-index/span edits (`applyTranscriptSpanEdits` in `@clipyk/core`) so 1-to-many word expansions (e.g. Urdu → Roman Urdu) never drift downstream timestamps.
   - Approve or veto candidate cuts in `cuts.json`.
   - If choreographing captions, inspect `ve schema caption-choreography --json` and author `caption-choreography.json` (pass via `--caption-choreography`).
   - Inspect `ve schema scenes --json` and `ve schema sfx-plan --json` and author `scenes.json`, `sfx-plan.json`, `screen-plan.json` (zooms, spotlights, PII/secret redactions), and `chapters.json`.
   - Author dark-mode animated isometric 3D technical diagrams and render them with `ve diagram <spec.json> -o diagram.mp4`. For story-driven 3D diagrams with Yoga HUD cards, chat bubbles, confidence meters, and state keyframes, read [`.agents/skills/isometric-story-diagram/SKILL.md`](./.agents/skills/isometric-story-diagram/SKILL.md) first.
   - Author lightweight declarative motion overlays (kinetic text, `{}` counters, progress rings, speed rays, particle bursts, and procedural 48 kHz SFX) in `.motion` files and verify/render with `ve motion check|still|sheet|sound|render` (use `--alpha` for transparent ProRes 4444 `.mov` compositing over footage).
   - **Published npm scope:** External/standalone scripts install from `@clipyk-cli/core`, `@clipyk-cli/renderer`, and `@clipyk-cli/scenes` (the monorepo workspace uses `@clipyk/*`).
   - **Custom Video Graphics:** Default to bespoke TypeScript frame renderers using `@clipyk/renderer` (`takumi-js`, `@napi-rs/canvas`, `@chenglou/pretext`, `yoga-layout`, `timeline-orchestrator`, `motion-engine`, `mesh-gradient`, `audio-intelligence`, `post-process`, `parallel-render`, `@napi-rs/webcodecs`, and `ffmpeg`) rather than built-in `scenes.json` templates (`ve produce` keeps its built-in cues unchanged). Read [`.agents/skills/custom-video-graphics/SKILL.md`](./.agents/skills/custom-video-graphics/SKILL.md) first.
   - **Developer Video Graphics Taste & Theming:** Before designing or rendering any technical explainer video, animated benchmark chart, isometric 2.5D system architecture diagram, or code-native UI graphic, read [`.agents/skills/developer-video-graphics/SKILL.md`](./.agents/skills/developer-video-graphics/SKILL.md) for the required obsidian-and-cobalt color system, state-driven dimming, speaker safe zones, typography, motion restraint, and anti-slop rules (without preset templates).
4. **Pre-Render Review & Final Render Loop (CLI + Web Editor):**
   - Stage `render-props.json` without waiting for a full MP4 render: `ve produce <input> --no-llm --plan-only --no-open-editor --transcript ... --scenes ... --screen-plan ... --chapters ... --cuts ...`
   - For local browser review, open `ve edit <workdir>` (spatial frame-pinned comments land in `feedback/<id>.png`, readable via `ve feedback list <workdir> --json` and `ve feedback resolve <id> <workdir>`). In static/sandboxed agent environments (such as Gemini Canvas), bundle a single-file local-streaming editor with `bun run build:standalone --workdir <workdir> --compact -o <out.html>` (add `--embed-video` only for small clips; omit it for large >100 MB videos) so the user can stream local videos or workdirs from disk and export/copy `overrides.json`.
   - Final render once approved: `ve produce <input> --no-llm --transcript ... --scenes ... --screen-plan ... --chapters ... --cuts ... --clip-window <start:end> --no-open-editor -o out.mp4`

## Change-Impact & Sync Matrix

Before finishing any change, check every row whose **Trigger** matches your diff, complete the required sync + verification steps, and run `bun run check:sync` (or state `Docs: N/A` / `Sync: N/A` with a brief reason in the PR description when genuinely not applicable):

| Trigger (files changed)                                          | Required Sync                                                                                                                                                                                                                                                                                                                                         | Required Verification                                                             |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `apps/editor/src/**`                                             | Run `bun run build` (`ve edit` serves `apps/editor/dist`). Regenerate `docs/site/editor.html` via `bun run build:standalone -o docs/site/editor.html` if updating the published Pages editor.                                                                                                                                                         | `bun run build`, `bun run check:react:changed`, `bun --filter @clipyk/editor e2e` |
| `apps/cli/src/edit-routes-*.ts`                                  | Mirror new/changed `/api/*` routes in `scripts/standalone-shim-routes.ts` (or classify CLI-only routes in `scripts/check-sync.ts`).                                                                                                                                                                                                                   | `bun run test`, `bun run check:sync`                                              |
| `apps/cli/src/program*.ts`                                       | Update `docs/cli-commands.md`. Update `AGENTS.md` + `docs/agent-workflow.md` if the agent workflow changed. For `produce` flags, classify the wizard tier in `apps/cli/src/interactive/produce-wizard.ts` and mirror in `.agents/skills/produce-video/SKILL.md`. Update `.agents/skills/verify-clipyk/features/*.md` if user-facing behavior changed. | `bun run test`, `bun run check:sync`                                              |
| `packages/core/src/scene-schema.ts`, `scene-registry.ts`         | Sync `packages/core/src/scene-props-controls.ts`, `packages/scenes/src/SceneLayer.tsx` (+ component), `packages/renderer/src/yoga-canvas-*.ts`, and `apps/cli/src/schema-cmd.ts`.                                                                                                                                                                     | `bun run typecheck`, `bun run test`, `bun run check:sync`                         |
| `packages/core/src/captions.ts`, `overrides-*.ts`                | Keep `packages/core/src/browser.ts` exports Node-free and sync `packages/scenes`, `packages/renderer`, `packages/core/src/producer/feedback-plan-schema.ts`, and `apps/editor/src/editReducer*.ts`.                                                                                                                                                   | `bun run typecheck`, `bun run build`, `bun run test`                              |
| `isometric-diagram-schema.ts`, `motion-dsl.ts`, graphics engines | Update matching `.agents/skills/*/SKILL.md` (`isometric-story-diagram`, `custom-video-graphics`, `developer-video-graphics`) and `docs/cli-commands.md`.                                                                                                                                                                                              | `bun run test`, `bun run check:sync`                                              |
| `apps/cli/src/setup/manifest.ts`                                 | Verify upstream asset URLs resolve across the platform matrix.                                                                                                                                                                                                                                                                                        | `bun run check:urls`                                                              |
| Real-render bug fix                                              | Log or cite a numbered entry in `docs/PHASE1-FINDINGS.md`.                                                                                                                                                                                                                                                                                            | Regression test                                                                   |
| Release / version bump                                           | Bump all 4 lockstep `package.json` versions (`apps/cli`, `packages/core`, `packages/renderer`, `packages/scenes`) last — see `RELEASES.md`.                                                                                                                                                                                                           | `bun run test`, `bun run typecheck`, `bun run build`                              |
