# @ossclip/renderer

Part of [**ossclip**](https://github.com/itsyasirkhandev/ossclip-ffmpeg) — a local-first CLI that turns a talking-head take or screen recording into a finished video: silence and filler words cut, word-timed kinetic captions, face-aware framing, and LLM-planned code-rendered on-screen graphics.

This package contains the native FFmpeg render pipeline, the Remotion composition, and the SVG/3D isometric scene renderers.

It is published so the CLI can depend on it and so the pieces are reusable, but the supported entry point is the CLI:

```sh
npm install -g ossclip
ossclip doctor
```

APIs here move between rounds — pin an exact version if you depend on them directly.

**Documentation:** [github.com/itsyasirkhandev/ossclip-ffmpeg](https://github.com/itsyasirkhandev/ossclip-ffmpeg)

## Licence

MIT. Remotion rendering depends on [Remotion](https://www.remotion.dev/), which carries [its own two-tier licence](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md).
