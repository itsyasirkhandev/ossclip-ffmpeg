# Render a finished video

`ossclip produce` runs the full pipeline — transcribe, silence/filler cuts, captions, framing, optional scenes/screen-plan, and native FFmpeg rendering with EBU R128 loudness normalization — to produce a playable MP4.

## Sub-features

- `produce-offline-render` renders a finished H.264 + AAC MP4 with burned-in captions using `--transcript`, `--no-llm`, `--no-open-editor`, and `--no-youtube`.
- `produce-plan-only` stages `production.json` and `render-props.json` without rendering via `--plan-only` (or `--no-render`).
- `produce-scenes` overlays custom motion-graphics cards and captions supplied via `--scenes <scenes.json>` without an LLM.
- `produce-clip-window` renders a bounded time range with `--clip-window <start:end>`.
- `produce-color-grade` applies preset or `.cube` LUT color grading via `--color-grade`.

## How to get to it (user POV)

- Run `ossclip produce <input.mp4> -o out.mp4` for cut + captions with no LLM.
- Run `ossclip produce <input.mp4> --produce -o out.mp4` to include LLM-planned graphics.
- Run `ve produce <input.mp4> --no-llm --no-open-editor --transcript ... --scenes ... -o out.mp4` in an agent workflow.

## Driving it with drive.sh and CLI

Preconditions:

- `.agents/skills/verify-ossclip/scripts/drive.sh doctor` reports green `ffmpeg` and `ffprobe`.
- A fresh disposable directory `$WD` exists.

- **Run offline FFmpeg render.** Run `.agents/skills/verify-ossclip/scripts/drive.sh produce`. Exit code `0`, `out.mp4` is created, and `ffprobe` reports `codec_name=h264`, `width=1080`, `height=1920`, `codec_name=aac`, and a duration within `0.35s` of `render-props.json` `outputDurationSec` (baseline: `11.50s` rendered vs `11.41s` planned).
- **Stage without rendering.** Run `bun ./apps/cli/src/index.ts produce fixtures/fixture.mp4 --transcript fixtures/fixture.transcript.json --no-llm --plan-only --no-open-editor --workdir "$WD/plan"`. Exit code `0` and `render-props.json` lands in the workdir without invoking the final encode.
- **Proof.** Confirm `docs/verification/<timestamp>-produce/` contains `doctor.txt`, `stdout.txt`, `ffprobe.txt`, `production.json`, `render-props.json`, and `report.txt` after `$WD` is removed.

## Gotchas

- Always pass `--no-open-editor` in headless or automated runs so `produce` does not attempt to launch a browser or block on the editor server.
- A small container-duration delta (typically `+0.09s` to `+0.22s`) between `outputDurationSec` and `ffprobe` duration is expected from AAC priming and loudnorm re-encoding; the assertion budget is `0.35s`.
- Skip `--produce` unless specifically verifying the LLM planner; it requires external API credentials and incurs network/token cost. Use `--scenes fixtures/scenes.json` for deterministic graphics verification.
- On Windows CI runners without an NVIDIA GPU, hardware acceleration must remain disabled (software `libx264`), which is separately guarded by `.github/workflows/render-e2e.yml`.
