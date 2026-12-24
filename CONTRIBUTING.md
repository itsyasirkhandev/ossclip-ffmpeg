# Contributing to clipyk

Thanks for looking. This is a small, opinionated project — the fastest way to get a change merged is to know how it's built before you write one.

## Get it running

```sh
bun install
bun run build            # builds the editor page (`clipyk edit` serves it)
bun run clipyk doctor   # checks ffmpeg, whisper-cli, the model, a provider key
```

`doctor` is the fast answer to "why did that fail" — it prints the exact fix per missing prerequisite. You need `ffmpeg`/`ffprobe`, [whisper.cpp](https://github.com/ggml-org/whisper.cpp) with a ggml model, and Node ≥ 22. `bun run clipyk setup` provisions the missing pieces into `~/.clipyk` if you'd rather not install them yourself. An LLM key is needed only for `--produce`; the cut-and-caption path is fully offline.

Run the pipeline on your own footage:

```sh
bun run clipyk produce input.mp4 --produce -o out.mp4
bun run clipyk edit "<work directory>"
```

## Verify before you push

```sh
bun run typecheck
bun run check                                      # Vite+ format & lint checks
bun run test                                       # unit tests (Vite+ / Vitest)
bun run check:fallow:audit                         # dead code, duplication & complexity audit
bun run check:react:changed                        # React Doctor check on changed files
bun --filter @clipyk/editor exec playwright test  # editor e2e (needs `bun run build` first)
```

CI runs these checks on every PR. The e2e suite drives a real edit server against a fixture workdir; it is the only thing that catches a broken gesture, so please run it if you touched `apps/editor`.

## How this repo works

**Findings-first.** Every fix traces to a numbered entry in [`docs/PHASE1-FINDINGS.md`](./docs/PHASE1-FINDINGS.md) — a defect seen in a real render, what caused it, and what changed. That log is the project's memory: it is why old decisions don't get silently re-litigated. If you fix something real, add an entry. If you're fixing something already logged, say which §.

**The layers.**

```
packages/core      pipeline: transcribe, analyze, cut, captions, framing, OCR/redaction, LLM producer
packages/scenes    scene components + stage geometry (shared by preview and render)
packages/renderer  FFmpeg render pipeline, Remotion composition, and SVG/3D isometric scene renderers
apps/cli           the CLI (published as `clipyk`, also aliased as `ve`)
apps/editor        the direct-manipulation editor (`clipyk edit`)
```

**Two invariants worth knowing before you touch the editor.** Every user edit lands in `overrides.json`, a file the producer never writes — that's what lets a re-run re-plan the video and keep your edits. And every visible element carries a `data-edit-id`; the drag/resize/retype machinery is generic over that attribute, so a new component gets transforms for free by tagging its elements.

## Opening a PR

- One concern per PR. A bugfix and a refactor in one diff take three times as long to review.
- Tests for behaviour, not for coverage. A test that would have caught the bug is worth more than five that restate the implementation.
- Match the surrounding code — comment density included. Comments here explain _why_, especially where a simpler-looking approach was tried and failed.
- Say what you verified and on what footage. "Works on my 40s portrait take, e2e green" is a real report.

## Scope

Things deliberately **not** in scope, so you don't build one and find out at review: a hosted version, a web uploader, a GUI installer, stock B-roll, TTS, speaker diarisation. (`clipyk setup` is not the rejected GUI installer — it's CLI provisioning of the same toolchain doctor checks, and it deliberately stays that. Likewise `clipyk publish` is not the rejected web uploader — it posts from your machine, on your own accounts, through a Postiz instance you run yourself.) Long-form highlight selection is a real gap, not a rejected one — see the README's scope note if you want to take it on, and open an issue first so the design gets discussed before the code. The roadmap — what's next, what needs a design issue first, what's rejected — lives in [`ROADMAP.md`](./ROADMAP.md).

## Where docs live

| directory / file          | committed? | what belongs there                                                                 |
| ------------------------- | ---------- | ---------------------------------------------------------------------------------- |
| `docs/cli-commands.md`    | yes        | complete CLI & `ve` deterministic agent command reference                          |
| `docs/site/`              | yes        | the published single-page reference + the shipped images                           |
| `docs/PHASE1-FINDINGS.md` | yes        | defect log — the project's memory                                                  |
| `docs/assets/`            | **no**     | screen-recording masters only (multi-MB, re-recorded whenever the UI moves)        |
| `docs/local/`             | **no**     | working drafts: launch copy, post scripts, evaluation notes, anything half-thought |

`docs/local/` is ignored as a whole directory, so a new draft needs no new `.gitignore` rule.

## Docs assets

The shipped images live in `docs/site/assets/` — one copy, served as the Pages site and linked from the README with a `./docs/site/assets/…` path. Screen recordings are re-made whenever the UI moves, so the multi-MB masters stay OUT of git (`docs/assets/` is ignored); only the derived, size-budgeted asset is committed. To regenerate the editor GIF from a fresh recording:

```sh
ffmpeg -i docs/assets/editor-preview.mp4 \
  -vf "fps=12,scale=900:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=192[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3" \
  docs/site/assets/editor-preview.gif
```

Keep it under ~8MB: GitHub renders a GIF inline on the README, but a `<video>` tag pointing at a repo-relative MP4 does not render at all.

Renaming the asset is how you force GitHub to re-render it. The README image is served through a caching proxy keyed on the URL, so replacing bytes at the same path leaves the old frame on the repo page long after `raw.githubusercontent` serves the new one.

## Bugs

The useful bug report for a video tool has: the command you ran, the relevant part of `report.txt`, the source's shape (portrait/landscape, length), and — if it's a visual defect — a frame. `clipyk doctor` output helps for anything that smells environmental.

## Licence

Contributions are MIT, matching the project. Note that rendering depends on Remotion, which carries [its own two-tier licence](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md) — see the README's Licensing section.
