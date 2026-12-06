import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { WORKDIR, isPlaying, playheadFrac, settle, selectBlockAt } from "./interactionsHelpers";

test("the timeline scrubs on press-and-drag; a click inside a block selects WITHOUT seeking (Task 3 + field report 2026-08-07)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  const track = (await page.locator("[data-testid='playhead']").locator("..").boundingBox())!;

  // Field report 2026-08-07 inverted Task 4: a click inside a graphic block
  // used to ALSO seek to the clicked fraction, which moved the playhead on
  // every scene selection. Now the click selects (the Inspector's timing
  // section is the oracle — it renders only for a selected scene) and the
  // playhead stays parked. By id, not nth(): derived `take-*` blocks fill
  // the gaps (Task A), so ordinal positions name different blocks.
  const before = await playheadFrac(page);
  const block = (await page.getByTestId("timeline-block-scene-2").boundingBox())!;
  await page.mouse.click(block.x + block.width * 0.7, block.y + block.height / 2);
  await expect(page.getByTestId("timing-range")).toBeVisible();
  await page.waitForTimeout(150);
  expect(Math.abs((await playheadFrac(page)) - before)).toBeLessThan(0.02);

  // Task 3: press-and-drag seeking. The 16%-38% stretch used to be a bare
  // gap; it is now the `take-0` PLAIN block (Task A) — which still scrubs,
  // deliberately: a plain block's window is derived, so it has no move-drag
  // to start, and the takes cover most of the track now — losing press-and-
  // drag seeking over them would regress this very gesture. The one change
  // (field report 2026-08-07): the seek starts once the press TRAVELS past
  // the click threshold — a bare press-and-release is a selection, so the
  // playhead must not jump until the pointer actually moves.
  const y = track.y + track.height / 2;
  await page.mouse.move(track.x + track.width * 0.25, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 0.33, y, { steps: 4 });
  await expect.poll(() => playheadFrac(page)).toBeGreaterThan(0.31);
  await page.mouse.move(track.x + track.width * 0.19, y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => playheadFrac(page)).toBeLessThan(0.21);
});

test("SPACE toggles playback globally, but types a space inside a field (Task 5)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  expect(await isPlaying(page)).toBe(false);

  await page.keyboard.press("Space");
  await expect.poll(() => isPlaying(page)).toBe(true);
  await page.keyboard.press("Space");
  await expect.poll(() => isPlaying(page)).toBe(false);

  // Guard: with focus in an inspector field, SPACE is typing, not transport.
  // A NAMED free-text field, not a positional `.last()`: the old locator
  // grabbed whatever input happened to render last — the captions feature
  // added a checkbox there (which blurs after toggle per Task 2, making
  // Space transport again by design), and the nearest text input was a
  // select-on-focus NumberField that Space wipes. The guard this test pins
  // is about typing words, and fontDisplay is the Theme section's font
  // picker: still a real input (its box empties while the menu is open), so
  // `before` is "" and the length check stays meaningful only for the value
  // the space lands on.
  const field = page.getByTestId("theme-fontDisplay");
  await field.click();
  const before = await field.inputValue();
  await page.keyboard.press("Space");
  expect(await isPlaying(page)).toBe(false);
  expect((await field.inputValue()).length).toBeGreaterThanOrEqual(before.length);
});

test("dragging a block body moves the scene in time, keeping its duration; a click never pins (Task 6)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);

  // The fixture's second graphic scene (12.10–16.71s) has ~7s of clear room
  // to its left and almost none to its right — drag LEFT so the clamp cannot
  // mask a broken move. By id: derived `take-*` blocks fill the ordinal
  // positions now (Task A), and they deliberately do not move.
  const blockSel = page.getByTestId("timeline-block-scene-2");
  const before = (await blockSel.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 - 40, before.y + before.height / 2, {
    steps: 5,
  });
  await page.mouse.up();

  // On screen: moved left, same width — a move, not a resize.
  await expect
    .poll(async () => (await blockSel.boundingBox())!.x)
    .toBeLessThan(before.x - 20);
  const after = (await blockSel.boundingBox())!;
  expect(Math.abs(after.width - before.width)).toBeLessThan(2);
  // …and it pinned, exactly like an edge drag would.
  await expect(blockSel.getByText("PIN")).toBeVisible();

  // On disk: duration preserved to the millisecond.
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  const renderProps = JSON.parse(await readFile(join(WORKDIR, "render-props.json"), "utf8"));
  const cue = renderProps.baseSceneCues.find((c: { id: string }) => c.id === "scene-2");
  // The SRC-ANCHORED arm of `SceneTimingSchema`: since timing went audio-first
  // the editor converts the drag at the gesture and pins SOURCE seconds, so a
  // dropped block cannot snap back when the next derive changes the output
  // clock under it. There is no dual-write — asserting `startSec` here is what
  // went red on CI, and asserting either shape would let a regression back to
  // the output-clock arm pass.
  const timing = doc.scenes[cue.id].timing;
  expect(Object.keys(timing).sort()).toEqual(["srcEnd", "srcStart"]);
  // Comparable against the cue's OUTPUT-clock window only because this
  // project's fixture spans are the identity (the `recut` project rewrites
  // them, and playwright.config.ts serializes it behind everything else).
  expect(timing.srcStart).toBeLessThan(cue.startSec);
  expect(timing.srcEnd - timing.srcStart).toBeCloseTo(cue.endSec - cue.startSec, 3);

  // And a plain click on a block does NOT write a timing override: click the
  // FIRST block (untouched) and save — its scene must carry no timing.
  await page.locator('[data-testid^="timeline-block-"]').first().click();
  await page.keyboard.press("Meta+s");
  const doc2 = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  expect(doc2.scenes[renderProps.baseSceneCues[0].id]?.timing).toBeUndefined();
});

test("double-click retypes a caption word in place; the edit lands in overrides.json (Task 7a)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  // Park the playhead where a caption line is definitely on screen: seek
  // into the first scene block via the ruler (block clicks select, they no
  // longer seek — field report 2026-08-07).
  await selectBlockAt(page, page.locator('[data-testid^="timeline-block-"]').first());
  await page.waitForSelector("[data-caption-word]");

  const word = page.locator("[data-caption-word]").first();
  const wordIndex = await word.getAttribute("data-caption-word");
  const was = await word.getAttribute("data-caption-text");
  // The SOURCE anchor the edit is keyed on (§137). The fixture's
  // render-props.json predates the field entirely, so this attribute exists
  // only because the editor's load path backfilled it from the file's spans —
  // asserting on it therefore covers the repair as well as the key.
  const srcStart = await word.getAttribute("data-caption-src");
  expect(srcStart).not.toBeNull();
  const box = (await word.boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);

  const input = page.getByTestId("caption-edit");
  await expect(input).toBeVisible();
  // The input seeds with the RAW word, not a decorated rendering.
  await expect(input).toHaveValue(was!);
  await input.fill("RETYPED");
  await page.keyboard.press("Enter");

  // The stage caption updates live…
  await expect(page.locator(`[data-caption-word="${wordIndex}"]`)).toHaveText(/RETYPED/);
  // …and the override survives a save, keyed and guarded.
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  // Keyed by source milliseconds, NOT by the word's position — the whole
  // point of §137. Derived here rather than hardcoded, so a wrong derivation
  // fails this rather than a changed fixture silently agreeing with it.
  const key = `w${Math.round(Number(srcStart) * 1000)}`;
  expect(doc.captions[key]).toEqual({ text: "RETYPED", was });
  expect(doc.captions[wordIndex!]).toBeUndefined();
});

test("Delete turns a scene into a restorable ghost and its window into a take (Task C)", async ({
  page,
}) => {
  await page.goto("/");
  await settle(page);
  const block = page.getByTestId("timeline-block-scene-3");
  await block.click();
  await page.keyboard.press("Delete");
  // Delete now ASKS (§139) — Enter takes the preselected default, which is
  // the graphic, so everything below this line is unchanged from Task C.
  await expect(page.getByTestId("delete-scene-modal")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("delete-scene-modal")).toHaveCount(0);

  // The scene block is GONE from the timeline — not a selectable ghost
  // (field report 2026-08-31: edits on the deleted id landed nowhere the
  // player reads). The selection remaps to the take that took over the
  // window, whose panel carries the way back.
  await expect(block).toHaveCount(0);
  await expect(page.getByTestId("restore-scene-scene-3")).toBeVisible();
  // …and on disk the delete is soft: hidden: true under the scene's id.
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  expect(doc.scenes["scene-3"].hidden).toBe(true);

  // Restore DELETES the key — not hidden: false — and the block comes back.
  await page.getByTestId("restore-scene-scene-3").click();
  await expect(block).toHaveCount(1);
  await expect(block).toHaveCSS("border-style", "solid");
  await page.keyboard.press("Meta+s");
  await expect(page.getByTestId("dirty")).toHaveCount(0);
  const doc2 = JSON.parse(await readFile(join(WORKDIR, "overrides.json"), "utf8"));
  expect("hidden" in doc2.scenes["scene-3"]).toBe(false);
});
