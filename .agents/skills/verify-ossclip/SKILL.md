---
name: verify-ossclip
description: Drive the real ossclip-ffmpeg CLI (and local web editor) end to end to prove user-facing behavior — deterministic offline fixture in, verified production.json, render-props.json, FCPXML markers, diagrams, and FFmpeg MP4 renders out, with no whisper and no LLM. Use before opening a PR or tagging a release, after touching the CLI, core pipeline, FFmpeg renderer, scenes, or editor server, or whenever a claim about ossclip-ffmpeg behavior needs live evidence instead of reading the diff.
---

# Verify ossclip-ffmpeg

`ossclip-ffmpeg`'s primary user surface is the **`ossclip` / `ve` CLI** (`bun ./apps/cli/src/index.ts`, also aliased as `bun run ossclip` and `bun run ve`). Its secondary surfaces are the **local web editor** (`ossclip edit <workdir> --port <n> --no-open`) and the **standalone single-file HTML editor** (`bun ./scripts/build-standalone-editor.ts`).

This skill drives the real CLI against a deterministic offline fixture (no whisper, no LLM, no network) and captures surviving proof artifacts outside the disposable workdir.

## Launch

CLI commands are short-lived foreground processes — there is no long-running server to keep alive.

1. Install workspace dependencies once from the repository root:

```sh
bun install --frozen-lockfile
```

If the environment has Node.js `< 20` on `PATH` (where the `vp config` prepare hook fails on `node:util` `styleText`), install safely with:

```sh
bun install --frozen-lockfile --ignore-scripts
```

2. Run the CLI from this checkout, never from a globally installed `ossclip` binary:

```sh
bun ./apps/cli/src/index.ts <command> [args...]
```

(On Bun 1.4+ / standard CI, `bun run ossclip <command>` and `bun run ve <command>` are aliases for the same entrypoint; invoking `bun ./apps/cli/src/index.ts` directly works across all Bun versions and working directories.)

3. For the **local web editor** (`ossclip edit`), build the editor bundle once (`bun run build`, which writes `apps/cli/editor-dist`), then launch against a disposable workdir on an explicit free port:

```sh
bun ./apps/cli/src/index.ts edit "$WD" --port <free-port> --no-open &
EDIT_PID=$!
```

Readiness for `ossclip edit` is `GET http://127.0.0.1:<free-port>/api/health` returning HTTP 200 with `{"app":"ossclip","workdir":"...","pid":<int>}`.

Teardown deletes only the disposable `$WD` (and kills `$EDIT_PID` if an editor server was started).

## Doctor

Run the read-only preflight first whenever starting a verification run or when anything looks off:

```sh
bun ./apps/cli/src/index.ts doctor
```

Or through the helper script:

```sh
.agents/skills/verify-ossclip/scripts/drive.sh doctor
```

`doctor` checks:
- `node` (runtime major version)
- `ffmpeg` and `ffprobe` — **required** for all offline verification drives
- `whisper-cli` and `whisper model` — optional for offline `--transcript` drives (required only for live ASR)
- `LLM provider` — optional (required only for `--produce` and LLM-backed `cover`)
- `editor page` (`apps/cli/editor-dist`) — required only when driving `ossclip edit`

If `ffmpeg` or `ffprobe` is red, **stop and fix that first** — downstream results are meaningless without them. Report any red optional rows honestly rather than claiming an all-green doctor.

## Drive

Every drive runs offline, deterministically, and isolated via `--workdir "$WD"`.

### Deterministic fixture

`fixtures/fixture.transcript.json` is committed in git as the ground-truth 22-word transcript (`17.90s`). `fixtures/*.mp4` is gitignored:
- If `espeak-ng` is installed, `bun ./scripts/make-fixture.mjs` generates `fixtures/fixture.mp4`, `landscape.mp4`, `letterboxed.mp4`, and `mixed-framing.mp4`. **Important:** `make-fixture.mjs` also rewrites `fixtures/fixture.transcript.json` with local `espeak-ng` timings — restore `git checkout -- fixtures/fixture.transcript.json` afterwards so the committed ground truth does not drift.
- If `fixtures/fixture.mp4` is absent and `espeak-ng` is unavailable, `.agents/skills/verify-ossclip/scripts/drive.sh` synthesizes a deterministic `1080x1920 @ 30fps, 17.90s` speech-envelope video inside `$WD` from `fixtures/fixture.transcript.json` using `ffmpeg` alone, leaving `fixtures/` untouched.

### Core CLI drives

```sh
WD=$(mktemp -d)

# 1. Cut + caption planning (offline, ~3-6s)
bun ./apps/cli/src/index.ts transcribe fixtures/fixture.mp4 \
  --transcript fixtures/fixture.transcript.json \
  --workdir "$WD"

# 2. NLE marker export (both spellings must match)
bun ./apps/cli/src/index.ts analyze fixtures/fixture.mp4 \
  --transcript fixtures/fixture.transcript.json \
  --workdir "$WD/analyze" --out "$WD/cuts.fcpxml"

# 3. Isometric 3D diagram render (offline, deterministic JSON spec)
bun ./apps/cli/src/index.ts diagram fixtures/call-router-diagram.json \
  --preview-png "$WD/diagram.png" -o "$WD/diagram.mp4"

# 4. Full native FFmpeg render (offline, ~14s)
bun ./apps/cli/src/index.ts produce fixtures/fixture.mp4 \
  --transcript fixtures/fixture.transcript.json \
  --no-llm --no-open-editor --no-youtube \
  --workdir "$WD/produce" -o "$WD/out.mp4"
```

**Isolation.** Always pass `--workdir "$WD"`. Without `--workdir`, `ossclip` writes into `<input-dir>/.ossclip`, polluting `fixtures/` and breaking determinism for the next run. Two runs with distinct `--workdir` directories (and distinct `--port` values for `ossclip edit`) are completely independent. Never drive a workdir a user is actively editing.

**Stable handles.** Assert on versioned JSON (`production.json`, `render-props.json`), XML structure (`cuts.fcpxml`), and `ffprobe` streams/duration — not on prose formatting in terminal output.

## Evidence

Copy proof artifacts out of `$WD` into `docs/verification/<UTC-timestamp>-<mode>/` (or an explicit `--evidence-dir <dir>`) **before** cleanup. `docs/verification/` is gitignored.

| Artifact | What it proves |
|---|---|
| `doctor.txt` | Preflight environment state (`ffmpeg`, `ffprobe`, runtime, optional tools). |
| `production.json` | Pipeline decisions: `version: 1`, `source.probe`, `cleanup`, `transcript.words`, `analysis.silences`, `cutlist`, `render` dimensions. |
| `render-props.json` | Renderer inputs: `spans`, `captionLines`, `outputDurationSec`, `sceneCues`, `zoomPlan`, `face`. |
| `report.txt` | Human-readable cut report matching `production.json`. |
| `transcript.json` | Exact transcript consumed by the run. |
| `stdout.txt` | Full command output, timings, framing/zoom diagnostics. |
| `cuts.fcpxml` | Exported NLE markers from `analyze` / `analyse`. |
| `ffprobe.txt` | Video/audio codecs, dimensions, duration, and byte size of rendered `out.mp4` or `diagram.mp4`. |
| `diagram.png` | Rendered mid-animation preview frame from `ossclip diagram`. |

**Proof standards.**
- Drive the real CLI command, never internal helper functions or test-only entry points.
- Capture both the command output and the persisted side effects (`production.json`, `render-props.json`, `cuts.fcpxml`, `out.mp4`).
- Assert on values, not just exit code 0: an empty cutlist or zero-duration MP4 is a failure even if the process exits 0.
- For `transcribe`, verify cleanup-level monotonicity (`exact` removes strictly less than `standard`, and `aggressive` removes at least as much as `standard`).

Known-good baseline for `fixtures/fixture.mp4` + `fixtures/fixture.transcript.json` at `standard` cleanup:
- Source: `1080x1920 @ 30fps · 17.90s`, 22 injected words
- `production.json`: `version: 1`, `cleanup: "standard"`, 8-entry `cutlist` (4 `remove`: `silence`, `filler`, `silence`, `silence`; 4 `keep` spans), `render: { width: 1080, height: 1920, fps: 30 }`
- `render-props.json`: non-empty `spans` and `captionLines`, `outputDurationSec` ~`11.41s`
- `produce` render: playable `h264` (`1080x1920`) + `aac` MP4 with `ffprobe` duration within `0.3s` of `outputDurationSec` (observed: `11.50s`)
- Framing: `no face detected in 9 sampled frames` fallback to ASSUMED framing is expected on `fixture.mp4`

## Cleanup

```sh
rm -rf "$WD"
```

If an `ossclip edit` server was started for the run, stop only the PID you started:

```sh
kill "$EDIT_PID" 2>/dev/null || true
wait "$EDIT_PID" 2>/dev/null || true
```

Never kill processes by name (`pkill`/`killall`), never `rm -rf` inside `fixtures/`, and **never delete the evidence directory** during cleanup. Confirm that proof files remain readable at `$EVIDENCE` after `$WD` is removed.

## Helpers

`.agents/skills/verify-ossclip/scripts/drive.sh` is the executable verification harness. It runs doctor, prepares an isolated `$WD` (and deterministic fixture if needed), drives the selected feature(s), runs assertions, saves surviving evidence outside `$WD`, and removes `$WD` on exit (including on failure):

```sh
.agents/skills/verify-ossclip/scripts/drive.sh doctor
.agents/skills/verify-ossclip/scripts/drive.sh transcribe              # default fixture + cleanup monotonicity
.agents/skills/verify-ossclip/scripts/drive.sh transcribe landscape    # drive fixtures/landscape.mp4
.agents/skills/verify-ossclip/scripts/drive.sh analyze                 # analyze + analyse parity + FCPXML check
.agents/skills/verify-ossclip/scripts/drive.sh diagram                 # call-router-diagram.json -> MP4 + PNG
.agents/skills/verify-ossclip/scripts/drive.sh produce                 # full offline FFmpeg render + ffprobe check
.agents/skills/verify-ossclip/scripts/drive.sh all                     # run full offline verification suite
.agents/skills/verify-ossclip/scripts/drive.sh all --evidence-dir /tmp/ossclip-proof
```

## Feature map

[`features/README.md`](./features/README.md) indexes the mapped user-facing features. A proof that drives only `transcribe` is incomplete when a change touched rendering, NLE export, diagrams, or the web editor. Keep the map up to date with `/maintain-verification-skill`.
