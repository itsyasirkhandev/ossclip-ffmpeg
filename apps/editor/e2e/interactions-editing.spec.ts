import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { WORKDIR, playheadFrac, settle, selectBlockAt } from "./interactionsHelpers";

test("element corner handles resize by drag; the slider drives scale too (R12 §47)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  await selectBlockAt(page, page.locator('[data-testid^="timeline-block-"]').first());
  await page.waitForSelector("[data-edit-id]");
  const el = (await page.locator("[data-edit-id]").first().boundingBox())!;
  await page.mouse.click(el.x + el.width / 2, el.y + el.height / 2);
  await expect(page.getByTestId("overlay-box")).toBeVisible();

  // Position was already direct manipulation; size now is too: drag the SE
  // corner OUTWARD (away from the element's centre) to grow it.
  const handle = (await page.getByTestId("el-handle-se").boundingBox())!;
  const hx = handle.x + handle.width / 2;
  const hy = handle.y + handle.height / 2;
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  await page.mouse.move(hx + 40, hy + 25, { steps: 5 });
  await page.mouse.up();

  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  const renderProps = JSON.parse(await readFile(join(WORKDIR, "render-props.json"), "utf8"));
  const elements = doc.scenes[renderProps.baseSceneCues[0].id].elements as Record<
    string,
    { scale?: number }
  >;
  const scaled = Object.values(elements).find((t) => t.scale !== undefined);
  expect(scaled).toBeTruthy();
  expect(scaled!.scale!).toBeGreaterThan(1);
  // §48: the committed value is rounded, not float dust.
  expect(String(scaled!.scale).replace(/^-?\d+\.?/, "").length).toBeLessThanOrEqual(3);

  // And the scale slider exists as the coarse control for the same value.
  await expect(page.getByTestId("el-scale-slider")).toBeVisible();
});

test("element text edits live in the panel; the inline double-click input is gone (R12 §49)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  await selectBlockAt(page, page.locator('[data-testid^="timeline-block-"]').first());
  await page.waitForSelector("[data-edit-id]");
  const el = page.locator("[data-edit-id]").first();
  const elBox = (await el.boundingBox())!;
  await page.mouse.click(elBox.x + elBox.width / 2, elBox.y + elBox.height / 2);
  await expect(page.getByTestId("element-text")).toBeVisible();

  // The floating input used to open here, painting over the element while
  // the un-edited render showed behind it. Gone: a double-click adds no
  // input anywhere.
  const inputsBefore = await page.locator("input").count();
  await page.mouse.dblclick(elBox.x + elBox.width / 2, elBox.y + elBox.height / 2);
  await page.waitForTimeout(150);
  expect(await page.locator("input").count()).toBe(inputsBefore);

  // The panel edits the element and the stage follows live.
  await page.getByTestId("element-text").fill("REPLACED BY PANEL");
  await expect(el).toHaveText(/REPLACED BY PANEL/);
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  const renderProps = JSON.parse(await readFile(join(WORKDIR, "render-props.json"), "utf8"));
  const props = doc.scenes[renderProps.baseSceneCues[0].id].props;
  expect(JSON.stringify(props)).toContain("REPLACED BY PANEL");
});

test("switching layout never hides the graphic — every option keeps the scene on stage (R13)", async ({
  page,
}) => {
  // The author's repro: a ChatMock on blurred-behind, switched to any other
  // layout — the bubble, its text, and the selection box all vanished.
  // full-bleed was the deleting layout (its slot table has no graphic slot);
  // the sweep pins EVERY option so a future layout can't regress the same way.
  await page.goto("/");
  await settle(page);
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-5"));
  await expect(page.getByTestId("overlay-box")).toBeVisible();
  const layoutSelect = page.getByTestId("layout-select");
  await expect(layoutSelect).toHaveValue("blurred-behind");

  const graphic = page.locator('[data-edit-scene="scene-5"]');
  for (const layout of ["video-top", "pip-bubble", "graphic-only", "full-bleed", "blurred-behind"]) {
    await layoutSelect.selectOption(layout);
    await expect(graphic, layout).toBeVisible();
    await expect
      .poll(async () => {
        const b = await graphic.boundingBox();
        return b ? Math.min(b.width, b.height) : 0;
      }, { message: `graphic has no footprint under ${layout}` })
      .toBeGreaterThan(20);
    // The selection box tracks the graphic to its new slot…
    await expect(page.getByTestId("overlay-box"), layout).toBeVisible();
    // …and the Inspector's Graphic box stays editable (it used to disappear
    // with the slot on full-bleed).
    await expect(page.getByTestId("field-box-x"), layout).toBeVisible();
  }
  // Nothing was saved — reloading discards the sweep's in-memory overrides.
});

test("a layout swap re-slots a graphic the pipeline had routed elsewhere (R13)", async ({
  page,
}) => {
  // scene-3 carries a graphicRect BAKED into the base cue by
  // routeAroundSourceText — computed for its original video-top layout
  // (y=0.5). A layout override must drop it, or the graphic renders at the
  // old layout's routed position inside the new layout's staging.
  await page.goto("/");
  await settle(page);
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-3"));
  await expect(page.getByTestId("overlay-box")).toBeVisible();
  await page.getByTestId("layout-select").selectOption("blurred-behind");

  const stage = (await page.getByTestId("stage").boundingBox())!;
  // blurred-behind's own slot starts at y=0.24; the stale routed rect sat at
  // y=0.5. Poll until the graphic sits in the NEW slot's band (±0.05 for
  // frame-pixel quantization) — a graphic still parked at 0.5 never passes.
  await expect
    .poll(async () => {
      const b = await page.locator('[data-edit-scene="scene-3"]').boundingBox();
      return b ? Math.abs((b.y - stage.y) / stage.height - 0.24) < 0.05 : false;
    })
    .toBe(true);
});

test("timeline zoom: the track widens, scrolls, and gestures stay calibrated (R14 §53)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  const scroller = page.getByTestId("timeline-scroller");
  const viewport = (await scroller.boundingBox())!;
  const track = page.getByTestId("playhead").locator("..");
  // Fit (the default): the track spans the viewport, no scroll, zoom-out
  // honestly disabled.
  expect((await track.boundingBox())!.width).toBeLessThanOrEqual(viewport.width + 2);
  await expect(page.getByTestId("zoom-out")).toBeDisabled();

  await page.getByTestId("zoom-in").click();
  await page.getByTestId("zoom-in").click();
  await expect(page.getByTestId("zoom-level")).toHaveText("4×");
  expect((await track.boundingBox())!.width).toBeGreaterThan(viewport.width * 3.5);

  // The widened track scrolls horizontally.
  const scrolled = await scroller.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
    return el.scrollLeft;
  });
  expect(scrolled).toBeGreaterThan(viewport.width * 2);

  // Gestures stay calibrated on the wide, scrolled track: a click inside a
  // late block still selects it (clicks no longer seek — field report
  // 2026-08-07 — so the ruler carries the seek half of the calibration
  // check, at the same scrolled-content x the block sits at).
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-5"));
  await expect(page.getByTestId("timing-range")).toContainText("27.61s");
  const frac = await playheadFrac(page);
  expect(frac).toBeGreaterThan(27.61 / 31.92458 - 0.01);
  expect(frac).toBeLessThan(31.65 / 31.92458 + 0.01);

  // Fit returns to the whole clip in view.
  await page.getByTestId("zoom-fit").click();
  await expect(page.getByTestId("zoom-level")).toHaveText("1×");
  expect((await track.boundingBox())!.width).toBeLessThanOrEqual(viewport.width + 2);
});

test("view zoom magnifies the preview and NEVER writes an override (R15 §55b)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  const before = (await page.getByTestId("stage").boundingBox())!;
  // The preview is container-sized now (§55a) — sanity: bigger than the old
  // fixed 380px sliver would ever allow the 9:16 frame to be.
  expect(before.height).toBeGreaterThan(500);

  await page.getByTestId("view-zoom-in").click();
  await expect(page.getByTestId("view-zoom-level")).toHaveText("125%");
  await expect
    .poll(async () => (await page.getByTestId("stage").boundingBox())!.width)
    .toBeGreaterThan(before.width * 1.2);

  // Alt-drag pans the magnified view — the camera moves, the document does
  // not: no dirty flag, no selection, nothing in the override layer.
  const area = page.getByTestId("stage").locator("..");
  const stageBox = (await page.getByTestId("stage").boundingBox())!;
  await page.keyboard.down("Alt");
  await page.mouse.move(stageBox.x + 100, stageBox.y + 100);
  await page.mouse.down();
  await page.mouse.move(stageBox.x + 40, stageBox.y + 60, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  void area;

  await page.getByTestId("view-zoom-fit").click();
  await expect(page.getByTestId("view-zoom-level")).toHaveText("100%");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
});

test("caption position: per-scene slider, and Apply to all scenes (R15 §56)", async ({
  page,
}) => {
  const cleanDoc = await readFile(join(WORKDIR, "overrides.json"), "utf8").catch(() => "");
  await page.goto("/");
  await settle(page);
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-0"));
  const word = page.locator("[data-caption-word]").first();
  await expect(word).toBeVisible();
  const before = (await word.boundingBox())!.y;

  const slider = page.getByTestId("caption-y-slider");
  await slider.focus();
  await page.keyboard.press("Home"); // 0.05 — far above any layout's anchor
  await expect.poll(async () => (await word.boundingBox())!.y).toBeLessThan(before - 60);

  // The bulk fan-out (§56b): one click, every scene, one undo step.
  await page.getByTestId("caption-y-all").click();
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  const renderProps = JSON.parse(await readFile(join(WORKDIR, "render-props.json"), "utf8"));
  for (const cue of renderProps.baseSceneCues) {
    expect(doc.scenes[cue.id]?.captionY, cue.id).toBeCloseTo(0.05, 5);
  }

  // Leave no residue: restore the pre-test doc on disk.
  await page.request.put("/api/overrides", {
    data: cleanDoc || JSON.stringify({ theme: {}, scenes: {}, captions: {} }),
    headers: { "content-type": "application/json" },
  });
});

test("a drag at the timeline's edge pages the view and keeps going (R15 §58)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  // Zoom to 4× so the track genuinely overflows the scroller.
  await page.getByTestId("zoom-in").click();
  await page.getByTestId("zoom-in").click();
  await expect(page.getByTestId("zoom-level")).toHaveText("4×");
  const scroller = page.getByTestId("timeline-scroller");
  const sb = (await scroller.boundingBox())!;
  // Zoom buttons anchor about the viewport centre, so scrollLeft is already
  // nonzero — start the paging assertions from the left bound.
  await scroller.evaluate((el) => {
    el.scrollLeft = 0;
  });

  // A scrub that runs off the right edge pages forward by a viewport width…
  const ruler = (await page.getByTestId("ruler").boundingBox())!;
  await page.mouse.move(sb.x + sb.width * 0.5, ruler.y + ruler.height / 2);
  await page.mouse.down();
  await page.mouse.move(sb.x + sb.width - 2, ruler.y + ruler.height / 2, { steps: 6 });
  await page.mouse.move(sb.x + sb.width - 1, ruler.y + ruler.height / 2);
  await expect
    .poll(async () => scroller.evaluate((el) => el.scrollLeft))
    .toBeGreaterThan(sb.width * 0.8);
  await page.mouse.up();

  // …and a block-body drag does the same, with the DRAG continuing across
  // the page: the committed window ends past what the first viewport could
  // even display (0..~8s at 4×).
  await scroller.evaluate((el) => {
    el.scrollLeft = 0;
  });
  const block = (await page.getByTestId("timeline-block-scene-0").boundingBox())!;
  await page.mouse.move(block.x + block.width / 2, block.y + block.height / 2);
  await page.mouse.down();
  await page.mouse.move(sb.x + sb.width - 2, block.y + block.height / 2, { steps: 8 });
  // Two wiggles past the cooldown so a second page can fire — the drag must
  // survive the content shifting underneath it.
  await page.waitForTimeout(350);
  await page.mouse.move(sb.x + sb.width - 1, block.y + block.height / 2);
  await page.waitForTimeout(100);
  await page.mouse.up();
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8").catch(() => "{}"));
  const timing = doc.scenes?.["scene-0"]?.timing;
  // Committed on release like any move drag (unsaved doc — read the app's
  // state instead: the block's own label survives, so assert via the
  // Inspector's timing range).
  void timing;
  await expect(page.getByTestId("timing-range")).not.toContainText("0.09s –");
  // Cleanup: reload discards the unsaved move.
});

test("transcript view: search, retype 1:1 through the caption layer, jump (R15 §59)", async ({
  page,
}) => {
  const cleanDoc = await readFile(join(WORKDIR, "overrides.json"), "utf8").catch(() => "");
  await page.goto("/");
  await settle(page);
  await page.getByTestId("transcript-toggle").click();
  await expect(page.getByTestId("transcript-panel")).toBeVisible();
  // The ONE-LINE hint (2026-08-18) — the full scope contract collapsed
  // behind the panel's ? toggle, so the always-visible text is just the
  // three gestures.
  await expect(page.getByTestId("transcript-panel")).toContainText(
    "Click to jump · double-click to retype · drag to select",
  );

  // Search narrows by highlight; the first fixture word is "Claude".
  await page.getByTestId("transcript-search").fill("claude");
  await expect(page.getByTestId("transcript-panel")).toContainText("match");

  // Retype word 0 through the panel — it lands in the SAME caption override
  // layer the stage double-click writes (base-guarded, produce-applied).
  await page.getByTestId("transcript-word-0").dblclick();
  const edit = page.getByTestId("transcript-edit");
  await expect(edit).toBeVisible();
  await edit.fill("CLAWD");
  await edit.press("Enter");
  await expect(page.getByTestId("transcript-word-0")).toHaveText("CLAWD");
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  // Source-anchored, not positional (§137). The panel exposes no source time
  // of its own, so derive it from the same file the editor loaded: this
  // fixture predates `srcStart` and has ONE identity span
  // (srcIn 0 → outIn 0), so the backfilled anchor is the word's `start`.
  // Derived rather than hardcoded, so a wrong derivation fails here instead
  // of a changed fixture silently agreeing with it.
  const renderProps = JSON.parse(await readFile(join(WORKDIR, "render-props.json"), "utf8"));
  const w0 = (renderProps.baseCaptionLines ?? renderProps.captionLines)[0].words[0];
  const key = `w${Math.round((w0.srcStart ?? w0.start) * 1000)}`;
  expect(doc.captions[key]).toEqual({ text: "CLAWD", was: "Claude" });
  // The old positional key must not be written alongside it. NOT an
  // assertion on the whole map: the workdir is shared across this file's
  // tests, and the stage-retype test above deliberately leaves its own
  // source-keyed edit behind.
  expect(doc.captions["0"]).toBeUndefined();

  // Clicking a word jumps the preview to its start.
  await page.getByTestId("transcript-word-5").click();
  await expect.poll(() => playheadFrac(page)).toBeGreaterThan(0.01);

  await page.request.put("/api/overrides", {
    data: cleanDoc || JSON.stringify({ theme: {}, scenes: {}, captions: {} }),
    headers: { "content-type": "application/json" },
  });
});

test("the keybinds reference opens with ? and the top-bar button, closes with esc (R16 §63)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  // Select FIRST — the modal's backdrop owns clicks while it is open. Seek
  // into the scene too: the overlay box needs its DOM mounted, and block
  // clicks no longer seek (field report 2026-08-07).
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-0"));
  await expect(page.getByTestId("overlay-box")).toBeVisible();
  await page.keyboard.press("?");
  const modal = page.getByTestId("shortcuts-modal");
  await expect(modal).toBeVisible();
  // It documents the bindings this suite exercises — a stale list fails here.
  await expect(modal).toContainText("split the scene at the playhead");
  await expect(modal).toContainText("select previous / next scene");
  await expect(modal).toContainText("play / pause");
  // Esc closes the MODAL without also clearing the selection through the
  // Overlay's own Esc handler.
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(page.getByTestId("overlay-box")).toBeVisible();
  // The top-bar button is the discoverable path to the same reference.
  await page.getByTestId("shortcuts-button").click();
  await expect(page.getByTestId("shortcuts-modal")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("⌘B splits the scene at the playhead; undo heals it (R16 §61)", async ({ page }) => {
  await page.goto("/");
  await settle(page);
  const blocks = page.locator('[data-testid^="timeline-block-"]');
  const before = await blocks.count();
  // Park the playhead mid-scene (~2.6s, comfortably clear of both edges)
  // and select — two gestures now, the click no longer seeks (field report
  // 2026-08-07); ⌘B still cuts at the PLAYHEAD, wherever it was parked.
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-0"));
  await page.keyboard.press("Meta+b");
  await expect(blocks).toHaveCount(before + 1);
  // The second half is a real, selectable scene named by its start time.
  const half = page.locator('[data-testid^="timeline-block-scene-0\\@"]');
  await expect(half).toHaveCount(1);
  await half.click();
  await expect(page.getByTestId("timing-range")).toBeVisible();
  // One undo takes the cut back — it is an edit like any other.
  await page.keyboard.press("Meta+z");
  await expect(blocks).toHaveCount(before);
});

test("⌥+arrows select the neighbour scene; ⌘+arrows jump to scene starts (R16 §62)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  // Ruler-seek mid-scene, then select — the click alone no longer moves the
  // playhead (field report 2026-08-07), and this test's "select ≠ seek"
  // assertion below needs it parked measurably off zero.
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-0"));
  // ⌥→ moves the SELECTION to the next block (the take after scene-0) —
  // the Inspector heading flips from Scene to Take.
  await expect(page.locator("text=Scene").first()).toBeVisible();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(page.locator("text=Take").first()).toBeVisible();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page.locator("text=Scene").first()).toBeVisible();
  // …and the playhead has not moved off the click position (select ≠ seek).
  const fracBefore = await playheadFrac(page);
  expect(fracBefore).toBeGreaterThan(0.02);

  // ⌘→ jumps the PLAYHEAD to the next scene's beginning AND selects it
  // (§72) — cursor there, scene selected, play starts from that point.
  await page.keyboard.press("Meta+ArrowRight");
  await expect.poll(() => playheadFrac(page)).toBeGreaterThan(5.0 / 31.92458 - 0.01);
  await expect(page.locator("text=Take").first()).toBeVisible();
  await page.keyboard.press("Meta+ArrowLeft");
  await expect.poll(() => playheadFrac(page)).toBeLessThan(0.02);
  await expect(page.locator("text=Scene").first()).toBeVisible();
});

test("ctrl/cmd+scroll on the preview zooms the view (R16 §73)", async ({ page }) => {
  await page.goto("/");
  await settle(page);
  // The listener attached during the LOADING screen — to a node that did not
  // exist yet — so the documented shortcut was dead in every session. A real
  // ctrl-wheel dispatched at the stage is the regression test the buttons
  // could never be.
  await expect(page.getByTestId("view-zoom-level")).toHaveText("100%");
  await page.getByTestId("stage").evaluate((el) => {
    el.dispatchEvent(
      new WheelEvent("wheel", { deltaY: -240, ctrlKey: true, bubbles: true, cancelable: true }),
    );
  });
  await expect
    .poll(async () => page.getByTestId("view-zoom-level").textContent())
    .not.toBe("100%");
  await page.getByTestId("view-zoom-fit").click();
  await expect(page.getByTestId("view-zoom-level")).toHaveText("100%");
});

test("the view follows the cursor out of the viewport (R16 §72)", async ({ page }) => {
  await page.goto("/");
  await settle(page);
  // Zoom to 4× and park at the far left, then drive the cursor rightward by
  // keyboard alone — the timeline must scroll to keep it in view.
  await page.getByTestId("zoom-in").click();
  await page.getByTestId("zoom-in").click();
  const scroller = page.getByTestId("timeline-scroller");
  await scroller.evaluate((el) => {
    el.scrollLeft = 0;
  });
  await page.getByTestId("timeline-block-scene-0").click();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Meta+ArrowRight");
  await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  const sb = (await scroller.boundingBox())!;
  const head = (await page.getByTestId("playhead").boundingBox())!;
  expect(head.x).toBeGreaterThanOrEqual(sb.x - 2);
  expect(head.x).toBeLessThanOrEqual(sb.x + sb.width + 2);
});

test("caption scale is a per-scene control like every other scale (R16 §64)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-0"));
  const word = page.locator("[data-caption-word]").first();
  await expect(word).toBeVisible();
  const sizeBefore = await word.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));

  const slider = page.getByTestId("caption-scale-slider");
  await slider.focus();
  await page.keyboard.press("End"); // 3× — the top of the range
  await expect
    .poll(() => word.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)))
    .toBeGreaterThan(sizeBefore * 2.5);
  // In-memory only — reloading elsewhere discards it; nothing was saved.
});

test("a strikethrough line's style is editable: struck, ✗ wrong, ✓ right (R16 §66)", async ({
  page,
}) => {
  const cleanDoc = await readFile(join(WORKDIR, "overrides.json"), "utf8").catch(() => "");
  await page.goto("/");
  await settle(page);
  // scene-2 is the fixture's StrikethroughReveal: "PROMPT" struck, "RUN
  // AGENTIC LOOPS" plain. Select the PLAIN line.
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-2"));
  await page.waitForSelector('[data-edit-id="line-1"]');
  const el = (await page.locator('[data-edit-id="line-1"]').boundingBox())!;
  await page.mouse.click(el.x + el.width / 2, el.y + el.height / 2);
  const style = page.getByTestId("line-style");
  await expect(style).toBeVisible();
  await expect(style).toHaveValue("plain");

  // ✓ right: the verdict glyph appears in the rendered scene.
  await style.selectOption("check");
  await expect(page.locator('[data-edit-scene="scene-2"]')).toContainText("✓");
  // struck: the whole-phrase fix the §66 report asked for — ANY line can be
  // struck from the editor now, not just the ones the producer chose.
  await style.selectOption("struck");
  await expect(page.locator('[data-edit-scene="scene-2"]')).not.toContainText("✓");
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  const lines = doc.scenes["scene-2"].props.lines;
  expect(lines[1].struck).toBe(true);
  expect(lines[0].struck).toBe(true); // untouched neighbour keeps its strike

  await page.request.put("/api/overrides", {
    data: cleanDoc || JSON.stringify({ theme: {}, scenes: {}, captions: {} }),
    headers: { "content-type": "application/json" },
  });
});

