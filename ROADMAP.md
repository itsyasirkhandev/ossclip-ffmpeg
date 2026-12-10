# Roadmap

What's next for ossclip, distilled from the open items in [`docs/PHASE1-FINDINGS.md`](./docs/PHASE1-FINDINGS.md). Ordering within a band is not a promise; real-footage reports move things up. If you want to take something on, open an issue first so the design gets discussed before the code (see [CONTRIBUTING](./CONTRIBUTING.md)).

## Next

Concrete, scoped, mostly logged as findings already:

- **Make source-text routing video-aware** (R27 §120). Routing dodges burned-in
  text without ever reading the video slot, so a moved graphic can land on the
  speaker in the layouts that author the two apart. Pinned as a failing test
  (`source-fit.test.ts`, `it.fails`); the scan is behind `--source-is-edited`
  now, so it can no longer fire on a raw take.
- `--safe-area <preset>` CLI flag — per-platform safe-area presets instead of
  the built-in default.
- Caption band derived from live occupancy rather than per-layout hand-tuned
  anchors.
- "Eyes open" in cover frame selection.
- `startSec`/`endSec` debug mirror on `production.json`.
- Real-footage validation of `--clip` across more long-form sources (§89a) —
  the newest pipeline stage, the least mileage.
- Watch the graphics count on real footage. The scene-count work shipped
  (**R25 §118**: an explicit target in the prompt, structure read from the
  take's own enumeration, under-delivery reported in `report.txt`) — what
  remains is evidence: a render that under-delivers *despite* the stated
  target is the trigger for a validate-and-retry pass.
- The exit's Backdrop Root over the scrim: `ExitFade` at `opacity < 1` empties
  the scrim's backdrop-filter, so the frost snaps to flat tint on the exit's
  first frame — the mirror of the entrance bug fixed in the element-motion
  round. `Scrim` should compute enter × exit opacity itself while `ExitFade`
  wraps only the content.
- Content springs vs the exit: stagger delays are constants, so a five-item
  `BulletList` at the 1.2s floor loses its last bullet (peaks at 41% opacity
  mid-exit). Deriving spring delays from cue duration is the fix, and it is
  a design round, not a patch.
- GAP-aware timeline snap targets. `snapTargets` (`timing.ts`) offers a
  neighbour's own `startSec`/`endSec`, but a start-edge drag that lands there
  gets pushed `GAP` (0.05s) further by `clampTiming`'s own floor — offering
  `prev.endSec + GAP` / `next.startSec - GAP` as additional targets alongside
  the raw edges would close that.

## Later — needs a design issue first

- **Semantic retake removal (reworded takes)** — the *spoken-marker* half
  shipped in R27 §122 (`--blooper-marker`), and consecutive near-identical
  sentences collapse automatically alongside it. Only a genuinely reworded
  retake (different words, same idea) remains semantic.
- **User cuts** — remove a bad bit after generation. Server-side first,
  editor second.
- **Multi-clip**: `--clip` producing N outputs from one take. Its own round
  by decision — the selection, dedup, and naming semantics all need design.
- **Per-frame face tracking** (the "Phase 4" deferral) — today framing is
  per-window, not per-frame.
- **Long-form highlight selection** beyond one window — a real gap, not a
  rejected one.
- **whisper.cpp darwin prebuilts** hosted as ossclip release assets, so macOS
  setup stops needing Homebrew. Recurring rebuild duty + unsigned-binary
  posture — needs a deliberate yes.

## Not planned

The rejected list, so nobody builds one and finds out at review: a hosted
version, a web uploader, a GUI installer, stock B-roll, TTS, speaker
diarisation. (`ossclip publish` is not the rejected web uploader — that item
is a hosted service uploading on ossclip's credentials; `publish` posts from
YOUR machine, on your accounts, through a Postiz instance you run, and it
deliberately stays that.) A Dockerfile stays out until someone actually asks for it in an
issue — for the target user, Docker Desktop is a taller cliff than
`ossclip setup`.

**Freeform TSX** stays out too: seven systems are keyed to the closed
component enum (`SceneComponentIdSchema`) — four of which fail *silently* on an
unknown component, including the grounding check that stops invented copy
reaching a frame. The registry grows instead, when a real render demands it,
the way `BulletList` and the 3D `IsometricDiagram` did.
