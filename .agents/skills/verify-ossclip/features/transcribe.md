# Cut and caption a take

`ossclip transcribe` runs the deterministic planning pipeline up to the transcript, cut report, framing plan, and `render-props.json` without rendering a final MP4.

## Sub-features

- `transcribe-offline` injects a ground-truth transcript via `--transcript` and skips Whisper completely.
- `transcribe-cleanup-levels` constructs cutlists at `exact`, `light`, `standard` (default), `aggressive`, and `tight`, removing monotonically more dead air as cleanup tightens.
- `transcribe-json` emits machine-readable JSON (`workdir`, `sourceDurationSec`, `wordCount`, `words`, `cutCandidates`) with `--json`.
- `transcribe-framing` detects faces or falls back to ASSUMED screen framing and writes `spans` and `captionLines` into `render-props.json`.
- `transcribe-remote` posts audio to an OpenAI-compatible server via `OSSCLIP_WHISPER_URL` or `--groq` when `--transcript` is omitted.

## How to get to it (user POV)

- Run `ossclip transcribe <input.mp4>` in a terminal.
- Run `ve transcribe <input.mp4> --json` in an agent workflow.
- Run `ossclip transcribe <input.mp4> --transcript <transcript.json> --workdir <dir>` for deterministic offline planning.

## Driving it with drive.sh and CLI

Preconditions:

- `.agents/skills/verify-ossclip/scripts/drive.sh doctor` reports green `ffmpeg` and `ffprobe`.
- A fresh disposable directory `$WD` exists (never omit `--workdir`).
- `fixtures/fixture.transcript.json` is unmodified in git.

- **Run standard offline transcribe.** Run `.agents/skills/verify-ossclip/scripts/drive.sh transcribe`. Exit code `0`, `production.json` has `version: 1`, `cleanup: "standard"`, 22 words, at least 3 cuts, `render: { width: 1080, height: 1920, fps: 30 }`, and `render-props.json` has non-empty `spans` and `captionLines`.
- **Verify cleanup monotonicity.** In the same `drive.sh transcribe` run, `transcribe` also runs with `--cleanup exact` and `--cleanup aggressive` in sibling workdirs. Removed seconds satisfy `exact < standard <= aggressive`.
- **Verify `--json` output.** Run `bun ./apps/cli/src/index.ts transcribe fixtures/fixture.mp4 --transcript fixtures/fixture.transcript.json --workdir "$WD/json" --json`. Exit code `0` and stdout ends with a JSON object containing `workdir`, `wordCount: 22`, `words`, and `cutCandidates`.
- **Verify alternate framing fixtures.** Generate fixtures with `bun ./scripts/make-fixture.mjs` (then `git checkout -- fixtures/fixture.transcript.json`) and run `.agents/skills/verify-ossclip/scripts/drive.sh transcribe landscape`. Exit code `0` and `production.json` records `1080x1920` output dimensions from the 16:9 source.
- **Proof.** Confirm `docs/verification/<timestamp>-transcribe/` contains `doctor.txt`, `stdout.txt`, `production.json`, `render-props.json`, `report.txt`, and `transcript.json` after `$WD` is removed.

## Gotchas

- Always pass `--workdir "$WD"`. Omitting it writes into `fixtures/.ossclip` and contaminates subsequent runs.
- `bun ./scripts/make-fixture.mjs` rewrites `fixtures/fixture.transcript.json` with local `espeak-ng` timestamps. Always restore `git checkout -- fixtures/fixture.transcript.json` so committed ground truth does not drift.
- `transcribe --json` prints human progress lines before the JSON block on stdout; parse the trailing JSON object rather than assuming the entire stdout stream is pure JSON.
- `fixtures/fixture.mp4` has no face, so `no face detected in 9 sampled frames — using the ASSUMED framing` is expected and not an error.
