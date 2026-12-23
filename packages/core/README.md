# @clipyk-cli/core

The framework-free pipeline behind [**clipyk**](https://github.com/itsyasirkhandev/clipyk). It handles project schemas, transcription, silence and filler cutting, word-timed captions, face-aware framing, color grading, OCR redaction planning, studio memory, and the LLM producer without pulling in React or FFmpeg rendering.

If you want to edit videos from the terminal instead of building custom tooling, install the CLI:

```sh
npm install -g clipyk
clipyk setup
```

## Install

```sh
npm install @clipyk-cli/core
```

> Inside the `clipyk` monorepo this package is named `@clipyk/core`. Releases publish it to npm under `@clipyk-cli/core`. APIs move between pre-1.0 versions, so pin an exact version if you import it directly.

## What's inside

- **Schemas and project state:** Zod schemas for timelines, cuts, captions, color grades, overrides (`overrides.json`), and all 18 built-in scene components (`scene-registry.ts`).
- **Audio and cut planning:** Silence, pause, filler, retake, and blooper-marker detection (`cutlist.ts`, `retake.ts`, `blooper.ts`), GCC-PHAT external audio sync (`audio-sync.ts`), and highlight-window selection (`clip.ts`).
- **Captions and language:** Timestamp-locked caption alignment (`transcript-align.ts`), repair reconciliation (`caption-retime.ts`), and semantic phrase choreography (`producer/caption-choreography.ts`).
- **Framing and screen recordings:** Face detection helpers (`face.ts`), crop framing (`framing.ts`), screen focus regions (`screen-focus.ts`), and OCR PII/secret redaction planning (`redactions.ts`, `redact-ocr.ts`).
- **NLE exports:** Premiere Pro XML and `.prproj`, DaVinci Resolve EDL, Final Cut Pro `.fcpxml`, OpenTimelineIO `.otio`, and raw cut-clip scripts.
- **Browser-safe entry:** Import pure schemas, math, and defaults from `@clipyk-cli/core/browser` inside React apps without Node I/O.

## Example

Validate scene props against the registry or load the default theme in a browser or Node script:

```ts
import { defaultTheme, SceneComponentIdSchema, SceneSchema } from "@clipyk-cli/core/browser";

const id = SceneComponentIdSchema.parse("MetricChart");
console.log(id, defaultTheme.accent);

const parsed = SceneSchema.safeParse({
  id: "intro-stat",
  component: "StatCard",
  startSec: 1.5,
  durationSec: 3.0,
  props: { value: "4.0×", label: "faster than Remotion" },
});
console.log(parsed.success);
```

## Related packages

- [`@clipyk-cli/scenes`](https://www.npmjs.com/package/@clipyk-cli/scenes) for shared React scene components and stage geometry
- [`@clipyk-cli/renderer`](https://www.npmjs.com/package/@clipyk-cli/renderer) for FFmpeg, `@napi-rs/canvas`, `takumi-js`, and `@napi-rs/webcodecs` rendering
- [`clipyk`](https://www.npmjs.com/package/clipyk) for the CLI (`clipyk` / `ve`), web editor, and bundled coding-agent skills

**Source and docs:** [github.com/itsyasirkhandev/clipyk](https://github.com/itsyasirkhandev/clipyk)

## License

MIT.
