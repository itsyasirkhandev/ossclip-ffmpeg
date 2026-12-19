# Render animated isometric diagrams

`ossclip diagram` (alias `ve diagram`) renders a dark-mode animated isometric 3D technical diagram directly from a declarative JSON specification into an H.264 MP4 and an optional mid-animation PNG preview, fully offline.

## Sub-features

- `diagram-mp4` renders a JSON diagram spec (nodes, edges, actors, state keyframes, Yoga HUD cards) into a playable H.264 MP4 via `-o <out.mp4>`.
- `diagram-preview-png` writes a single mid-animation verification frame via `--preview-png <preview.png>`.
- `diagram-schema-validation` rejects malformed JSON specs before invoking FFmpeg.

## How to get to it (user POV)

- Run `ossclip diagram <spec.json> -o diagram.mp4` in a terminal.
- Run `ve diagram <spec.json> --preview-png preview.png -o diagram.mp4` to inspect a still frame alongside the animation.

## Driving it with drive.sh and CLI

Preconditions:

- `.agents/skills/verify-ossclip/scripts/drive.sh doctor` reports green `ffmpeg` and `ffprobe`.
- `fixtures/call-router-diagram.json` exists in the repository.

- **Render diagram and preview frame.** Run `.agents/skills/verify-ossclip/scripts/drive.sh diagram`. Exit code `0`, stdout prints both `✓ diagram preview → ...` and `✓ diagram rendered → ...`, `ffprobe` confirms `codec_name=h264` with duration `> 1s` (baseline: `1166x620`, `56.0s`), and `diagram.png` is non-empty.
- **Proof.** Confirm `docs/verification/<timestamp>-diagram/` contains `doctor.txt`, `stdout.txt`, `ffprobe.txt`, and `diagram.png` after `$WD` is removed.

## Gotchas

- Always pass explicit `-o "$WD/diagram.mp4"` and `--preview-png "$WD/diagram.png"`; omitting `-o` writes `fixtures/call-router-diagram.mp4` next to the spec and dirties the repo.
- Rendering `call-router-diagram.json` takes ~25–35 seconds on CPU; keep it out of tight inner loops unless specifically verifying diagram rendering.
- Visually inspect `diagram.png` when changing Yoga layout, glyph rendering, or isometric camera math — `ffprobe` only proves the container is valid, not that text is unclipped.
