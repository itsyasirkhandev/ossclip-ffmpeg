---
name: remotion-animation
description: 'Build, render, and composite custom 3D and 2D motion-graphics animations with Remotion (React) for ossclip video scenes. Use whenever the user asks to generate animations with Remotion, build custom 3D architecture diagrams, motion graphics, kinetic typography, or replace an ossclip scene with a Remotion-rendered clip.'
---

# Remotion Animation Skill for `ossclip`

Use this skill when generating custom 2D/3D animations with **Remotion** and integrating them into `ossclip` video pipelines.

## 1. Core Remotion Best Practices

- **Timeline-driven only:** Every animation **must** be driven by `useCurrentFrame()`, `useVideoConfig()`, `interpolate()`, and `spring()`. **Never** use CSS `animation`, CSS `@keyframes`, or CSS `transition` — they are not synchronized to frame-by-frame rendering.
- **Deterministic & clamped:** Clamp `interpolate(..., { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })` when values should not overshoot after a cue completes.
- **Composition registration:** Register `<Composition id="..." component={...} durationInFrames={...} fps={30} width={1920} height={1080} />` in `src/index.tsx` via `registerRoot()`. Match `fps` and `durationInFrames = Math.round((endSec - startSec) * fps)` to the target `ossclip` scene window in `render-props.json`.
- **Real SVG icons & brand logos:** Prefer real inline SVG icons (browser, database/bucket, cloud, or official brand SVGs from the `ossclip` `library/` folder such as `nextjs-logo.svg` and `convex-logo.svg`) instead of plain text badges (`UI`, `API`, `FN`, `S3`).
- **Typography & color:** Match `ossclip`'s dark-mode palette (`#0b0b0e` background, `#f8fafc` foreground, `#2dd4bf` / `#f59e0b` accents) and system/Inter font stack (`-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif`).

## 2. Stage Layout & Subtitle-Safe Framing

- **Full-screen (`1920x1080`):** Keep the animated 3D/2D stage inside `top: 90px` to `bottom: 180px` so the bottom subtitle band (`y >= 821px` for `founder` ASS captions) remains unobstructed.
- **`split-left` scene card (`768x604`):** When rendering a side-panel scene for `split-left` (`x=1056, y=216`), design the root container at `768x604` (or `1920x1080` scaled cleanly) with rounded corners and matching `#0b0b0e` background.
- **3D CSS Perspective:** Use a wrapper with `perspective: 1800` and an inner stage with `transformStyle: 'preserve-3d'`, animating `rotateX`, `rotateY`, and `translateZ` across `frame` for crisp extruded depth without external WebGL shader boilerplate, or use `@remotion/three` + React Three Fiber when true 3D meshes are required.

## 3. Headless Rendering Pipeline

In sandboxed or policy-restricted environments where `http://localhost` is blocked in headless Chrome/Chromium (`net::ERR_BLOCKED_BY_ADMINISTRATOR`), `@remotion/renderer`'s default HTTP server cannot connect. Use this deterministic `file://` pipeline instead:

1. **Expose a frame-stepping hook in `src/index.tsx`:**
   ```tsx
   import { Composition, Internals, registerRoot } from 'remotion';

   const WrappedScene: React.FC = () => {
     const setFrame = Internals.useTimelineSetFrame();
     useEffect(() => {
       (window as unknown as { __setRemotionFrame?: (f: number) => void }).__setRemotionFrame = (f: number) => {
         setFrame({ MyScene: f });
       };
     }, [setFrame]);
     return <MyScene />;
   };
   ```
2. **Bundle & render via Playwright Chromium + FFmpeg `image2pipe`:**
   - Bundle `src/index.tsx` with `bundle()` from `@remotion/bundler`.
   - Launch Chromium with `--allow-file-access-from-files --use-gl=angle --use-angle=swiftshader --enable-webgl --ignore-gpu-blocklist`.
   - Open `file://<bundleLocation>/index.html`, wait for `window.__setRemotionFrame`.
   - For each frame `0 .. totalFrames - 1`: call `window.__setRemotionFrame(f)`, wait two `requestAnimationFrame` ticks, screenshot `#remotion-stage-root` as PNG, and pipe to:
     ```sh
     ffmpeg -y -f image2pipe -vcodec png -r 30 -i - \
       -vf scale=1920:1080:flags=lanczos \
       -c:v libx264 -preset medium -crf 16 -pix_fmt yuv420p scene.mp4
     ```
   *(If `localhost` is unrestricted in the environment, `npx remotion render src/index.tsx MyScene scene.mp4` works directly.)*

## 4. Compositing into `ossclip` & Visual Verification

1. **Swap the scene input in `filter_complex.txt`:**
   - Point the target scene's input index (from `baseSceneCues` in `render-props.json`) to the rendered Remotion `.mp4`.
   - For **full-screen** scenes, remove that scene's `between(t, start, end)` interval from `[vstg_b0]`'s speaker `overlay=...:enable='...'` and update the scene's `scale` to `1920:1080` and `overlay=x=0:y='round(...)'`.
   - Verify `ass=filename='...'` points to an up-to-date `subtitles.ass` generated with `generateAssSubtitles(captionLines, width, height, theme, { captionTheme, choreography })`.
2. **Inspect frames visually:** Extract at least 2 frames during the Remotion segment with `ffmpeg -ss <t> -i out.mp4 -frames:v 1 check.png` and verify:
   - Icons, labels, and 3D perspective render cleanly without clipping.
   - Subtitles sit below the animated stage and active word pills align over the spoken words.
