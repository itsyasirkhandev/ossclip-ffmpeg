# ossclip-ffmpeg verification map

This directory is the maintained source for verifying the user-facing behavior of `ossclip-ffmpeg`. Read this index before driving the app, then follow the matching feature file as the recipe.

## Baseline preconditions

- Run from the repository root with workspace dependencies installed (`bun install --frozen-lockfile`, or `bun install --frozen-lockfile --ignore-scripts` when Node `< 20` is on `PATH`).
- Invoke the CLI from this checkout via `bun ./apps/cli/src/index.ts` (never a globally installed `ossclip` binary).
- Pass a fresh disposable `--workdir "$WD"` on every CLI drive so concurrent runs never share state and `fixtures/` is never polluted.
- Run `.agents/skills/verify-ossclip/scripts/drive.sh doctor` first and require green `ffmpeg` and `ffprobe` rows (and green `editor page` before driving `ossclip edit`).
- Never drive an `ossclip edit` server or workdir that was not started by this verification run.

## Driving conventions

- Start every recipe from a fresh `--workdir` unless its preconditions say otherwise.
- Prefer structured outputs (`production.json`, `render-props.json`, `cuts.fcpxml`, `ffprobe`, `/api/health`) and ARIA roles/names (for the web editor) over terminal prose or CSS selectors.
- Treat every command as literal; keep flags and quoted arguments unchanged.
- Use `.agents/skills/verify-ossclip/scripts/drive.sh <mode>` for repeatable offline drives.
- Remove only the disposable `$WD` during cleanup; never remove proof artifacts under `docs/verification/` or `--evidence-dir`.

## Proof and skip reporting

- Capture the command, its output, and the persisted side effects (`production.json`, `render-props.json`, `cuts.fcpxml`, `ffprobe.txt`, `diagram.png`), not only exit code `0`.
- Assert on concrete values (cut counts, cleanup monotonicity, marker counts, codecs, dimensions, duration tolerance).
- Record the feature ID and entry point used with every artifact.
- Report an unreachable path with the attempted command and the unmet precondition; never report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior, followed by exactly four H2 sections in this order:

1. `Sub-features` — short IDs with one line for each behavior.
2. `How to get to it (user POV)` — every user entry point.
3. `Driving it with <harness>` — starts with `Preconditions:` and uses labeled bullets pairing each user action with an exact command and observable result.
4. `Gotchas` — traps that can waste or invalidate a verification run.

## Features

| Feature | File | Drive cost | Proven |
|---|---|---|---|
| Cut and caption a take (`transcribe`) | [transcribe.md](./transcribe.md) | ~3–6s, offline | **yes** — `drive.sh transcribe` (standard + cleanup monotonicity) |
| Render a finished video (`produce`) | [produce.md](./produce.md) | ~14s, offline FFmpeg | **yes** — `drive.sh produce` (1080x1920 h264+aac) |
| Export cuts as NLE markers (`analyze` / `analyse`) | [analyze.md](./analyze.md) | ~6s, offline | **yes** — `drive.sh analyze` (FCPXML + US/UK alias parity) |
| Render animated isometric diagrams (`diagram`) | [diagram.md](./diagram.md) | ~25–35s, offline FFmpeg | **yes** — `drive.sh diagram` (MP4 + PNG preview) |
| Edit captions, framing, and feedback in the browser (`edit`) | [edit.md](./edit.md) | needs built editor + browser | partial — covered by `bun --filter @ossclip/editor e2e` in CI |
| Check and provision prerequisites (`setup` / `doctor`) | [setup-doctor.md](./setup-doctor.md) | doctor is instant | doctor proven; `setup` covered by `setup-e2e.yml` |

Not yet mapped: `sync`, `audio`, `screen-audit`, `cover`, `publish`, `telemetry`, and the `--produce` LLM planner. Add them as they are driven.
