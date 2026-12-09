# Working in this repo

## Commands

```sh
pnpm test                # vitest, whole workspace — must be green before anything ships
pnpm typecheck           # tsc --noEmit across every package, in parallel
pnpm build               # builds the editor page the CLI serves from editor-dist/
pnpm check:fallow:audit  # dead code, duplication, and complexity audit on changed files
pnpm check:react:changed # React Doctor check on changed files
pnpm fixture             # generates a synthetic test video
pnpm vc --help           # run the `vc` CLI from source (alias: `pnpm ossclip`)
```

## AI Agent Video Editing Workflow (`vc`)

Read [`docs/cli-commands.md`](./docs/cli-commands.md) before running any `vc` / `ossclip` command to edit, sync, transcribe, analyze, render, or review videos.

The CLI handles every **deterministic** media step with zero internal LLM calls (`--no-llm`), while the AI agent handles **editorial taste**:

1. **Sync & Master (CLI):**
   - `vc sync <video> <audio> [-o synced.mp4]` — GCC-PHAT cross-correlation audio-video sync + mux.
   - `vc audio <input> --preset studio [-o clean.mp4]` — deterministic denoise, EQ, de-ess, and EBU R128 loudness normalization.
2. **Transcribe & Analyze (CLI):**
   - `vc transcribe <input> --groq --json` — fast Groq Whisper (`GROQ_API_KEY`, auto-chunked for >24 MB recordings) emitting `workdir`, indexed `words`, and mechanical `cutCandidates`.
3. **Editorial Plan (Agent):**
   - Repair ASR mishearings in `transcript.json`.
   - Approve or veto candidate cuts in `cuts.json`.
   - Inspect `vc schema scenes --json` and author `scenes.json`, `screen-plan.json` (zooms, spotlights, PII/secret redactions), and `chapters.json`.
   - Author dark-mode animated isometric 3D technical diagrams and render them with `vc diagram <spec.json> -o diagram.mp4`.
   - **Remotion Animations:** When asked to generate custom 2D/3D animations or motion graphics with Remotion, read [`.agents/skills/remotion-animation/SKILL.md`](./.agents/skills/remotion-animation/SKILL.md) first.
4. **Render & Review Loop (CLI + Web Editor):**
   - `vc produce <input> --no-llm --transcript ... --scenes ... --screen-plan ... --chapters ... --cuts ... --clip-window <start:end> --no-open-editor -o out.mp4`
   - Open `vc edit <workdir> --tunnel` (optional Cloudflare Quick Tunnel URL for remote review) to review with background chunk pipelining (`Bg Render` / `Fast Export`); spatial frame-pinned comments save annotated PNGs (`feedback/<id>.png`) inspectable via `vc feedback list <workdir> --json` and `vc feedback resolve <id> <workdir>`.
