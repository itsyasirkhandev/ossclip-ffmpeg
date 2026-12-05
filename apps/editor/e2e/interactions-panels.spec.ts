import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { WORKDIR, isPlaying, playheadFrac, settle, selectBlockAt } from "./interactionsHelpers";

test("BulletList: an enumeration component, items editable from the panel (R16 §67)", async ({
  page,
}) => {
  const cleanDoc = await readFile(join(WORKDIR, "overrides.json"), "utf8").catch(() => "");
  await page.goto("/");
  await settle(page);
  // Swap scene-2 to the new component via the R13 component select — the
  // registry defaults render immediately.
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-2"));
  await page.locator("select").first().selectOption("BulletList");
  await page.waitForSelector('[data-edit-id="item-0"]');
  await expect(page.locator('[data-edit-scene="scene-2"]')).toContainText("▸");

  // Items are first-class editable elements: select one, retype in the panel.
  const el = (await page.locator('[data-edit-id="item-0"]').boundingBox())!;
  await page.mouse.click(el.x + el.width / 2, el.y + el.height / 2);
  await expect(page.getByTestId("element-text")).toBeVisible();
  await page.getByTestId("element-text").fill("AI HARNESS");
  await expect(page.locator('[data-edit-id="item-0"]')).toContainText("AI HARNESS");
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  expect(doc.scenes["scene-2"].component).toBe("BulletList");
  expect(doc.scenes["scene-2"].props.items[0]).toBe("AI HARNESS");

  await page.request.put("/api/overrides", {
    data: cleanDoc || JSON.stringify({ theme: {}, scenes: {}, captions: {} }),
    headers: { "content-type": "application/json" },
  });
});

test("a split half inherits the original scene's edits (R16 §68)", async ({ page }) => {
  await page.goto("/");
  await settle(page);
  // The reported flow: style a take's captions, split it, and the RIGHT half
  // used to fall back to default caption placement and scale. nth(1): the
  // FIRST take is the 0.09s sliver before scene-0 — too thin to split and
  // sitting under the parked playhead's grab zone. Ruler-seek mid-take
  // first: the click only selects now (field report 2026-08-07), and ⌘B
  // below cuts at the playhead.
  await selectBlockAt(page, page.locator('[data-testid^="timeline-block-take-"]').nth(1));
  const scaleSlider = page.getByTestId("caption-scale-slider");
  await scaleSlider.focus();
  await page.keyboard.press("End"); // 3×
  const ySlider = page.getByTestId("caption-y-slider");
  await ySlider.focus();
  await page.keyboard.press("Home"); // 0.05

  // ⌘B works with the slider still focused (§70's yield rule) — the
  // playhead is already parked mid-take by the ruler seek above.
  const blocks = page.locator('[data-testid^="timeline-block-"]');
  const before = await blocks.count();
  await page.keyboard.press("Meta+b");
  await expect(blocks).toHaveCount(before + 1);

  // Select the RIGHT half (the one whose id carries the `@<split id>` suffix;
  // the suffix is the split's minted id since §137, not its time — which is
  // why the locator matches on the `@` and nothing more) — its panel shows the
  // inherited style, not the defaults.
  await page.locator('[data-testid^="timeline-block-take-"][data-testid*="\\@"]').first().click();
  await expect(page.getByTestId("caption-scale-slider")).toHaveValue("3");
  await expect(page.getByTestId("caption-y-slider")).toHaveValue("0.05");
  // Unsaved throughout — reloading elsewhere discards the experiment.
});

test("playback keys yield from controls, arrows step frames, graphics exit softly (R16 §69-71)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  await page.getByTestId("timeline-block-scene-0").click();

  // §71: plain arrows nudge the playhead one frame — even with a scene
  // selected (⌥/⌘+arrows own the bigger jumps).
  const frac0 = await playheadFrac(page);
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => playheadFrac(page)).toBeGreaterThan(frac0 + 0.003);
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => Math.abs((await playheadFrac(page)) - frac0)).toBeLessThan(0.002);

  // §70: a freshly-scrubbed slider used to swallow SPACE. Now the key blurs
  // the control and drives the transport.
  await page.getByTestId("zoom-slider").focus();
  await page.keyboard.press("Space");
  await expect.poll(() => isPlaying(page)).toBe(true);
  await page.keyboard.press("Space");
  await expect.poll(() => isPlaying(page)).toBe(false);

  // §69: near its end the graphic is mid-exit — faded, not blinking out
  // after the layout has already moved on. Seek via the RULER: the scene's
  // final 0.3s sits under the block's own resize handle, which swallows a
  // block click there.
  const ruler = (await page.getByTestId("ruler").boundingBox())!;
  const seekTo = (t: number) =>
    page.mouse.click(ruler.x + (t / 31.92458) * ruler.width, ruler.y + ruler.height / 2);
  await seekTo(4.95); // scene-0 ends at 5.09 — inside the exit window
  const fade = page.locator('[data-edit-scene="scene-0"] > div').first();
  await expect
    .poll(() => fade.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity)))
    .toBeLessThan(0.85);
  // …and mid-scene it is fully present.
  await seekTo(2.5);
  await expect
    .poll(() => fade.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity)))
    .toBeGreaterThan(0.99);
});

test("transcript wraps in place, and the pane is drag-resizable (R16 §65)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  await page.getByTestId("transcript-toggle").click();
  const body = page.getByTestId("transcript-body");
  await expect(body).toBeVisible();
  // The §65 report: caption lines rendered as unbreakable inline runs (no
  // whitespace between the word spans) and ran off the pane's right edge
  // behind a horizontal scrollbar. With real spaces they wrap in place —
  // and they stay real after 2026-08-18 round 3 moved each space INSIDE
  // the preceding span (to paint the selection band continuously): break
  // opportunities are the space characters, not the node boundaries, so
  // this assertion is the guard that the move kept the wrapping.
  expect(
    await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    "transcript must wrap, not scroll sideways",
  ).toBe(true);

  // Drag the divider right: the pane widens, the preview refits.
  const panel = page.getByTestId("transcript-panel");
  const before = (await panel.boundingBox())!;
  const stageBefore = (await page.getByTestId("stage").boundingBox())!;
  const divider = (await page.getByTestId("transcript-divider").boundingBox())!;
  await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
  await page.mouse.down();
  await page.mouse.move(divider.x + divider.width / 2 + 150, divider.y + 200, { steps: 5 });
  await page.mouse.up();
  const after = (await panel.boundingBox())!;
  expect(after.width).toBeGreaterThan(before.width + 120);
  // The stage yields the room: at this viewport the 9:16 preview is
  // height-bound, so its WIDTH holds while it shifts right; had it been
  // width-bound it would shrink. Either way it never overlaps the pane.
  await expect
    .poll(async () => (await page.getByTestId("stage").boundingBox())!.x)
    .toBeGreaterThan(stageBefore.x + 30);
  expect((await page.getByTestId("stage").boundingBox())!.width).toBeLessThanOrEqual(
    stageBefore.width + 1,
  );
  // …and still wrapping at the new width.
  expect(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

  // The width is remembered across a reload.
  await page.reload();
  await settle(page);
  await page.getByTestId("transcript-toggle").click();
  const reloaded = (await panel.boundingBox())!;
  expect(Math.abs(reloaded.width - after.width)).toBeLessThan(4);

  // Leave no residue for other tests' geometry.
  await page.evaluate(() => window.localStorage.removeItem("ossclip.transcriptWidth"));
});

test("pip bubble: roundness and placement are per-scene edits (R14 §52)", async ({ page }) => {
  await page.goto("/");
  await settle(page);
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-5"));
  await page.getByTestId("layout-select").selectOption("pip-bubble");

  // The PiP section appears with the layout switch, and the slot on stage is
  // the default circle.
  const slider = page.getByTestId("pip-roundness");
  await expect(slider).toBeVisible();
  const video = page.locator("[data-edit-video]");
  const radius = () =>
    video.evaluate((el) => Number.parseFloat(getComputedStyle(el).borderRadius));
  await expect.poll(radius).toBeGreaterThan(40);

  // Roundness to the minimum squares the mask off.
  await slider.focus();
  await page.keyboard.press("Home");
  await expect.poll(radius).toBeLessThan(1);

  // Placement: a smaller pip-y lifts the bubble.
  const topBefore = (await video.boundingBox())!.y;
  await page.getByTestId("field-pip-y").fill("0.2");
  await expect.poll(async () => (await video.boundingBox())!.y).toBeLessThan(topBefore - 20);

  // On disk: one pip object under the scene, exactly what the panel showed.
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  expect(doc.scenes["scene-5"].pip).toEqual({ cornerRadius: 0, y: 0.2 });

  // Leave no residue for later tests: reset the bubble, restore the layout,
  // save the clean doc back.
  await page.getByTestId("reset-pip").click();
  await page.getByTestId("layout-select").selectOption("blurred-behind");
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
});

test("undo/redo: toolbar buttons and ⌘⇧Z walk the history both ways (R17 §80)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  const undoBtn = page.getByTestId("undo-button");
  const redoBtn = page.getByTestId("redo-button");
  // A fresh session has no history in either direction.
  await expect(undoBtn).toBeDisabled();
  await expect(redoBtn).toBeDisabled();

  // One observable edit: split scene-0 at the playhead — parked mid-scene by
  // the ruler half of selectBlockAt (the block click alone no longer seeks,
  // field report 2026-08-07, and a split at 0 would produce no new block).
  const blocks = page.locator('[data-testid^="timeline-block-"]');
  const before = await blocks.count();
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-0"));
  await page.keyboard.press("Meta+b");
  await expect(blocks).toHaveCount(before + 1);
  await expect(undoBtn).toBeEnabled();

  // The button pair walks it back and forth.
  await undoBtn.click();
  await expect(blocks).toHaveCount(before);
  await expect(redoBtn).toBeEnabled();
  await redoBtn.click();
  await expect(blocks).toHaveCount(before + 1);

  // The keyboard pair does the same.
  await page.keyboard.press("Meta+z");
  await expect(blocks).toHaveCount(before);
  await page.keyboard.press("Meta+Shift+z");
  await expect(blocks).toHaveCount(before + 1);

  // A NEW edit after an undo abandons the redo branch — the universal
  // contract, and the reason redo needs no confirmation dialog.
  await page.keyboard.press("Meta+z");
  await expect(blocks).toHaveCount(before);
  await page.keyboard.press("Meta+b");
  await expect(blocks).toHaveCount(before + 1);
  await expect(redoBtn).toBeDisabled();
  await page.keyboard.press("Meta+z");
  await expect(blocks).toHaveCount(before);
});

test("transcript find: chevrons and Enter walk the matches with a counter (R17 §81)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  await page.getByTestId("transcript-toggle").click();
  // "free" appears exactly twice in the fixture — indices 10 and 90, far
  // enough apart that walking between them must scroll the pane.
  await page.getByTestId("transcript-search").fill("free");
  const count = page.getByTestId("transcript-match-count");
  await expect(count).toHaveText("1/2 matches");
  await expect(page.getByTestId("transcript-word-10")).toBeInViewport();

  await page.getByTestId("transcript-next").click();
  await expect(count).toHaveText("2/2 matches");
  await expect(page.getByTestId("transcript-word-90")).toBeInViewport();

  // Walking past the end wraps — the usual finder behaviour.
  await page.getByTestId("transcript-next").click();
  await expect(count).toHaveText("1/2 matches");
  await page.getByTestId("transcript-prev").click();
  await expect(count).toHaveText("2/2 matches");

  // Enter / ⇧Enter in the box are the keyboard chevrons.
  await page.getByTestId("transcript-search").press("Enter");
  await expect(count).toHaveText("1/2 matches");
  await page.getByTestId("transcript-search").press("Shift+Enter");
  await expect(count).toHaveText("2/2 matches");

  // No matches is said outright, and the chevrons disable.
  await page.getByTestId("transcript-search").fill("zzzznothing");
  await expect(count).toHaveText("0 matches");
  await expect(page.getByTestId("transcript-next")).toBeDisabled();
});

test("view zoom shrinks below 100% for arranging, floored at 25% (R17 §82)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  await expect(page.getByTestId("view-zoom-level")).toHaveText("100%");
  const fitWidth = (await page.getByTestId("stage").boundingBox())!.width;

  // − below the fitted size actually shrinks the Player — real width, not a
  // CSS transform, so gesture calibration holds at every zoom.
  await page.getByTestId("view-zoom-out").click();
  await expect(page.getByTestId("view-zoom-level")).toHaveText("75%");
  await expect
    .poll(async () => (await page.getByTestId("stage").boundingBox())!.width)
    .toBeLessThan(fitWidth * 0.85);

  await page.getByTestId("view-zoom-out").click();
  await expect(page.getByTestId("view-zoom-level")).toHaveText("50%");

  await page.getByTestId("view-zoom-out").click();
  await expect(page.getByTestId("view-zoom-level")).toHaveText("25%");
  await expect(page.getByTestId("view-zoom-out")).toBeDisabled();

  await page.getByTestId("view-zoom-fit").click();
  await expect(page.getByTestId("view-zoom-level")).toHaveText("100%");
});

test("Open raises the project picker; a recent click reopens the project (R17 §83)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  await page.getByTestId("open-button").click();
  const picker = page.getByTestId("project-picker");
  await expect(picker).toBeVisible();
  // The folder browser lists real directories from the server.
  await expect(page.getByTestId("project-fs-list")).toBeVisible();
  // Esc dismisses the switcher (a project is open — there is a way back).
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);

  // The server recorded this workdir as recent when it opened it — clicking
  // that entry drives the full switch path: POST /api/workdir, reload, and
  // the picker closes on success.
  await page.getByTestId("open-button").click();
  const recent = page.getByTestId("project-recent").first();
  await expect(recent).toBeVisible();
  await recent.click();
  await expect(picker).toHaveCount(0);
  await settle(page);
  await expect(page.getByTestId("timeline-block-scene-0")).toBeVisible();
  // The top bar names the open project.
  await expect(page.getByTestId("workdir-label")).toBeVisible();
});

test("a component's boolean props are editable from the Inspector (§153)", async ({ page }) => {
  // Before this, the Inspector only rendered a Text field, and only for STRING
  // props — so a component's booleans had no control anywhere in the UI and
  // were reachable only by hand-editing overrides.json. The controls are
  // derived from the component's own schema, so this also proves the editor
  // can read the registry in the browser bundle.
  await page.goto("/");
  await settle(page);

  // StatCard.inverted — false in the fixture.
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-0"));
  const inverted = page.getByTestId("prop-inverted");
  await expect(inverted).toBeVisible();
  await expect(inverted).not.toBeChecked();
  await inverted.check();
  await expect(inverted).toBeChecked();

  // ScreenshotFrame.kenBurns — the schema default is TRUE, and the checkbox
  // must report what the scene actually renders rather than assuming false.
  await selectBlockAt(page, page.getByTestId("timeline-block-scene-3"));
  const kenBurns = page.getByTestId("prop-kenBurns");
  await expect(kenBurns).toBeVisible();
  await expect(kenBurns).toBeChecked();

  // The screenshot's own content is reachable too: its data-edit-id used to be
  // "image" while the prop is "src", so selecting it offered nothing to edit.
  await expect(page.locator('[data-edit-id="src"]').first()).toHaveCount(1);
});

test("color grade: picking a preset previews live and saves the doc-global override", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);

  // The Color section rides the NO-selection panel (doc-global, like the
  // theme tokens) — a fresh load has nothing selected, so it is already up.
  const source = page.getByTestId("grade-source");
  await expect(source).toBeVisible();

  // The fixture workdir has no baked grade and no config default, so the
  // stage starts filter-free — the assertion below is then unambiguous.
  await expect(page.locator('filter[id^="ossclip-grade-"]')).toHaveCount(0);
  await source.selectOption("preset:punchy");

  // Live preview, parametric path: the spec is computed client-side with
  // core's own gradeToSvgFilterSpec and lands in the Player's props — the
  // VideoStage mounts its SVG filter the moment the prop arrives.
  await expect(page.locator('filter[id^="ossclip-grade-"]').first()).toBeAttached();
  // …and the sliders appear, showing the preset's own default intensity.
  await expect(page.getByTestId("grade-intensity")).toBeVisible();

  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  expect(doc.colorGrade).toEqual({ preset: "punchy" });

  // "Off" is an explicit false, not a deleted key — produce's override layer
  // treats them differently (off vs fall-through), so the write must too.
  await source.selectOption("off");
  await expect(page.locator('filter[id^="ossclip-grade-"]')).toHaveCount(0);
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc2 = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  expect(doc2.colorGrade).toBe(false);
});

test("click-away deselects, and the sidebar resizes by its edge (field report 2026-08-31)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);

  // Select a block — the Inspector leaves the global panel.
  await selectBlockAt(page, page.locator('[data-testid^="timeline-block-"]').first());
  await expect(page.getByText("Nothing selected (global tokens).")).toHaveCount(0);

  // A press on the empty dark area AROUND the player clears the selection.
  // The stage is centered, so a point just inside the stage area's left edge
  // (vertically centered, clear of the zoom bar) is outside the stage box.
  const area = (await page.getByTestId("stage").locator("..").locator("..").boundingBox())!;
  await page.mouse.click(area.x + 8, area.y + area.height * 0.5);
  await expect(page.getByText("Nothing selected (global tokens).")).toBeVisible();

  // The sidebar's left edge drags to resize, and the width sticks.
  const sidebar = page.getByTestId("sidebar");
  const before = (await sidebar.boundingBox())!;
  const handle = (await page.getByTestId("sidebar-resize").boundingBox())!;
  await page.mouse.move(handle.x + 3, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x - 100, handle.y + handle.height / 2, { steps: 5 });
  await page.mouse.up();
  const after = (await sidebar.boundingBox())!;
  expect(after.width).toBeGreaterThan(before.width + 50);
});

test("click-away also clears the transcript selection and its menu (field report 2026-08-31)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  await page.getByTestId("transcript-toggle").click();
  await expect(page.getByTestId("transcript-panel")).toBeVisible();

  // Select a word — the anchored selection menu appears.
  await page.getByTestId("transcript-word-3").click();
  await expect(page.getByTestId("transcript-selection-menu")).toBeVisible();

  // A press on the empty stage area (outside the panel) closes the menu and
  // drops the selection — same gesture that deselects a timeline block.
  const area = (await page.getByTestId("stage").locator("..").locator("..").boundingBox())!;
  await page.mouse.click(area.x + 8, area.y + area.height * 0.5);
  await expect(page.getByTestId("transcript-selection-menu")).toHaveCount(0);
});

test("per-take volume: the Audio slider writes video.volume and badges the block (2026-08-31)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  const take = page.locator('[data-testid^="timeline-block-take-"]').first();
  const takeId = (await take.getAttribute("data-testid"))!.replace("timeline-block-", "");
  await selectBlockAt(page, take);

  const slider = page.getByTestId("volume-slider");
  await expect(slider).toBeVisible();
  await slider.fill("0.5");
  // The badge appears where time lives; the control stays in the panel.
  await expect(page.getByTestId(`volume-badge-${takeId}`)).toHaveText("50%");

  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  expect(doc.scenes[takeId].video.volume).toBeCloseTo(0.5, 6);

  // Back to unity for the shared workdir — and the badge goes with it.
  await slider.fill("1");
  await expect(page.getByTestId(`volume-badge-${takeId}`)).toHaveCount(0);
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
});
