# Check and provision prerequisites

`ossclip doctor` runs a read-only preflight over every prerequisite and prints the exact fix for anything missing, while `ossclip setup` provisions ffmpeg, whisper-cli, and a Whisper model into `~/.ossclip`.

## Sub-features

- `doctor-preflight` checks `node`, `ffmpeg`, `ffprobe`, `whisper-cli`, the Whisper model, LLM provider detection, and `editor page` (`apps/cli/editor-dist`).
- `doctor-exit-code` exits `0` when all rows are green and `1` when any row is red, printing actionable fixes for each miss.
- `setup-provision` downloads and checksum-verifies prerequisites into `~/.ossclip` and records absolute paths in `~/.ossclip/config.json` without modifying `PATH`.
- `schema-inspect` prints machine-readable JSON schemas (`scenes`, `caption-choreography`, `sfx-plan`, `screen-plan`) via `ossclip schema <topic> --json`.

## How to get to it (user POV)

- Run `ossclip doctor` any time something looks wrong or before a verification run.
- Run `ossclip setup` once on a fresh machine to provision missing media/Whisper binaries.
- Run `ossclip schema scenes --json` to inspect authoring schemas.

## Driving it with drive.sh and CLI

Preconditions:

- Workspace dependencies are installed (`bun install --frozen-lockfile`, or `--ignore-scripts` on Node `< 20`).

- **Run read-only preflight.** Run `.agents/skills/verify-ossclip/scripts/drive.sh doctor`. `doctor.txt` is captured in `docs/verification/<timestamp>-doctor/`, and `PASS  doctor: ffmpeg` and `PASS  doctor: ffprobe` both print.
- **Inspect raw exit code and rows.** Run `bun ./apps/cli/src/index.ts doctor`. Every satisfied row starts with `✓`; any missing optional row (`whisper-cli`, `whisper model`, `LLM provider`, `editor page`) starts with `✗` and prints its exact fix.
- **Verify schema output.** Run `bun ./apps/cli/src/index.ts schema scenes --json`. Exit code `0` and stdout is valid JSON describing the `scenes` schema.
- **Proof.** Confirm `docs/verification/<timestamp>-doctor/doctor.txt` exists and accurately lists which rows passed and which optional rows were absent.

## Gotchas

- **Do not run `ossclip setup` during routine local verification.** It downloads hundreds of megabytes and mutates `~/.ossclip`, which is shared user state. Cold provisioning across macOS, Linux, and Windows is verified in `.github/workflows/setup-e2e.yml`.
- `ossclip doctor` exits `1` whenever any row is red, even optional rows (`whisper-cli`, `LLM provider`, `editor page`) that offline `--transcript` drives do not need. Report which rows were red rather than claiming an all-green doctor.
- `ossclip doctor` checks `node` major version `>= 22`, but `bun ./apps/cli/src/index.ts doctor` reports Bun's emulated `process.versions.node` (e.g. `v26`); if you also run `vp` (`bun run build`, `bun run lint`, `bun run test`), verify the actual `node --version` on `PATH` is `>= 20`.
