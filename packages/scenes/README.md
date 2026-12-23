# @clipyk-cli/scenes

Shared React scene components, caption themes, and stage geometry for [**clipyk**](https://github.com/itsyasirkhandev/clipyk). Both the browser web editor preview and the renderer import from here so placement, crops, safe areas, and caption coordinates stay identical between preview and final export.

If you just want to edit videos, install the CLI instead:

```sh
npm install -g clipyk
clipyk setup
```

## Install

```sh
npm install @clipyk-cli/scenes @clipyk-cli/core react
```

> Inside the `clipyk` monorepo this package is named `@clipyk/scenes`. Releases publish it to npm under `@clipyk-cli/scenes`. APIs move between pre-1.0 versions, so pin an exact version if you import it directly.

![Before and after: raw talking-head take beside clipyk output with captions, framing, and scene graphics](https://raw.githubusercontent.com/itsyasirkhandev/clipyk/main/docs/site/assets/demo.gif)

## What's inside

- **18 scene components:** `TitleCard`, `StatCard`, `RuleCard`, `StrikethroughReveal`, `BulletList`, `CodeCard`, `TerminalMock`, `KeyShortcut`, `TechBadge`, `ChatMock`, `IsometricDiagram`, `FlowDiagram`, `MetricChart`, `SplitCompare`, `ValidationChecklist`, `UploadProgress`, `ScreenshotFrame`, and `AnnotationSpotlight`.
- **Stage and framing math:** `VideoStage`, `stage.ts`, `stage-crop.ts`, `source-fit.ts`, `content-crop.ts`, and `overlay-rect.ts` for `9:16`, `16:9`, and `original` layouts.
- **Captions and tracks:** `CaptionTrack`, 5 caption themes (`default`, `founder`, `punch`, `boxed`, `minimal`), `captionAnchorForLine`, `SfxTrack`, `OverlayTrack`, `Watermark`, and `CoverInVideo`.
- **Screen focus and redaction geometry:** `screen-focus.ts` and `redactions.ts` shared across preview overlays and exported renders.

## Example

Compute safe caption geometry or inspect a built-in caption theme:

```ts
import { captionAnchorForLine, captionThemes } from "@clipyk-cli/scenes";

const theme = captionThemes.founder;
const anchor = captionAnchorForLine({
  width: 1080,
  height: 1920,
  lineCount: 2,
  aspect: "9:16",
});

console.log(theme.id, anchor);
```

## Related packages

- [`@clipyk-cli/core`](https://www.npmjs.com/package/@clipyk-cli/core) for schemas, cut planning, and transcript timing
- [`@clipyk-cli/renderer`](https://www.npmjs.com/package/@clipyk-cli/renderer) for FFmpeg, `@napi-rs/canvas`, `takumi-js`, and `@napi-rs/webcodecs` rendering
- [`clipyk`](https://www.npmjs.com/package/clipyk) for the CLI (`clipyk` / `ve`), web editor, and bundled coding-agent skills

**Source and docs:** [github.com/itsyasirkhandev/clipyk](https://github.com/itsyasirkhandev/clipyk)

## License

MIT. Optional Remotion preview/debugging carries [Remotion's own two-tier license](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md).
