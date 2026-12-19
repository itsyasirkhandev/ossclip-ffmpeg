# Edit captions, framing, and feedback in the browser

`ossclip edit <workdir>` serves a local web editor against a produced workdir so users can refine transcripts, captions, framing, zoom regions, covers, and frame-pinned feedback notes, persisting changes back to `overrides.json`.

## Sub-features

- `edit-server-health` serves `GET /api/health` returning `{"app":"ossclip","workdir":"...","pid":<int>}` and `GET /api/production` returning `renderProps` and `overrides`.
- `edit-transcript-captions` edits words in the transcript panel and persists updates into `overrides.json` so re-renders pick them up.
- `edit-framing-zoom` adjusts framing, crop, and zoom regions with live preview and persisted overrides.
- `edit-cover-preview` previews and regenerates covers on the correct source/final clock without a full video re-render.
- `edit-standalone-html` bundles a single-file local-streaming HTML editor via `bun ./scripts/build-standalone-editor.ts --workdir <workdir> -o <out.html>`.

## How to get to it (user POV)

- Run `ossclip edit <workdir>` after `transcribe` or `produce`.
- Run `ossclip edit <workdir> --port 5174 --no-open` to start the server without launching a browser.
- Run `bun run build:standalone --workdir <workdir> -o editor.html` for a standalone single-file HTML editor.

## Driving it with CLI, HTTP, and Playwright

Preconditions:

- Editor bundle is built (`bun run build`, producing `apps/cli/editor-dist`).
- A disposable workdir `$WD` already contains `render-props.json` (produced by `transcribe` or `produce`).
- A free localhost port `$PORT` is chosen (never reuse a port owned by a user session).

- **Start isolated server.** Run `bun ./apps/cli/src/index.ts edit "$WD" --port "$PORT" --no-open &` and save `EDIT_PID=$!`. Server prints the local URL without opening a browser.
- **Verify server health and payload.** Run `curl -sf "http://127.0.0.1:$PORT/api/health"` and `curl -sf "http://127.0.0.1:$PORT/api/production"`. `/api/health` returns JSON with `"app":"ossclip"` and matching `"pid"`; `/api/production` returns JSON containing `renderProps` and `overrides`.
- **Drive browser interactions (Playwright E2E).** Run `bun --filter @ossclip/editor e2e`. Playwright drives the real edit server and asserts transcript edits, timeline recut, popover positioning, sliver cuts, and render flows.
- **Stop server cleanly.** Run `kill "$EDIT_PID" && wait "$EDIT_PID" 2>/dev/null || true`. Only the server started by this run terminates.
- **Proof.** Capture `/api/health`, `/api/production`, persisted `overrides.json` after an edit, and Playwright screenshots/report on failure.

## Gotchas

- `ossclip edit` uses `--port <n>` and `--no-open` (not `--editor-port`, which is a flag on `ossclip produce`).
- `doctor` checks `editor page → apps/cli/editor-dist`. A missing or stale build means you are not driving your current edits; run `bun run build` first (requires Node `>= 20` because `vp build` uses `node:util` `styleText`).
- Always assert on the persisted `overrides.json` file on disk in addition to visible browser state — UI state and saved overrides are what can diverge.
- Never drive a workdir or port that a user already has open.
