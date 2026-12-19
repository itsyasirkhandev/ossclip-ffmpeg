# Export cuts as NLE markers

`ossclip analyze` (and its British-spelling alias `ossclip analyse`) runs cut analysis and exports the planned cuts as labelled markers or cut-clips for external NLEs such as Final Cut Pro, DaVinci Resolve, and Adobe Premiere.

## Sub-features

- `analyze-fcpxml` exports valid FCPXML v1.10 with `<marker>` elements aligned to `production.json` cuts (`--format fcpxml`, default).
- `analyze-alias-parity` resolves `ossclip analyse` identically to `ossclip analyze` and emits byte-identical output.
- `analyze-nle-formats` supports `--format premiere-xml`, `premiere-project`, `resolve-edl`, and `cut-clip`.
- `analyze-invalid-format` rejects unknown `--format` values with a non-zero exit instead of silently falling back.

## How to get to it (user POV)

- Run `ossclip analyze <input.mp4> --format fcpxml --out cuts.fcpxml` in a terminal.
- Run `ossclip analyse <input.mp4>` using British spelling.

## Driving it with drive.sh and CLI

Preconditions:

- `.agents/skills/verify-ossclip/scripts/drive.sh doctor` reports green `ffmpeg` and `ffprobe`.
- A fresh disposable directory `$WD` exists.

- **Drive FCPXML export and alias parity.** Run `.agents/skills/verify-ossclip/scripts/drive.sh analyze`. Exit code `0`, both `analyze` and `analyse` succeed, `diff -q` confirms byte-identical XML, and XML parsing confirms `<fcpxml>` contains one `<marker>` per `kind: "remove"` entry in `production.json` (4 markers on the baseline fixture).
- **Verify Resolve EDL export.** Run `bun ./apps/cli/src/index.ts analyze fixtures/fixture.mp4 --transcript fixtures/fixture.transcript.json --format resolve-edl --workdir "$WD/edl" --out "$WD/cuts.edl"`. Exit code `0` and `$WD/cuts.edl` is non-empty.
- **Proof.** Confirm `docs/verification/<timestamp>-analyze/` contains `doctor.txt`, `stdout.txt`, `stdout-analyse.txt`, and `cuts.fcpxml` after `$WD` is removed.

## Gotchas

- `analyze` does not take `--no-llm`; when no `claude` CLI is installed it logs a non-fatal warning that transcript repair was skipped and continues cleanly offline using the injected `--transcript`.
- Always pass `--out "$WD/cuts.fcpxml"` alongside `--workdir "$WD"`; omitting `--out` writes `<input>.fcpxml` directly inside `fixtures/` and dirties the git working tree.
- Resolve drops markers from FCPXML imports; use `--format resolve-edl` when testing Resolve marker workflows.
