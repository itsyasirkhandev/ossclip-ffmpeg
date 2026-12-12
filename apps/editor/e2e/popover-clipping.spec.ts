import { test, expect } from "@playwright/test";
import { settle } from "./interactionsHelpers";

async function expectInsideViewport(
  page: import("@playwright/test").Page,
  locator: import("@playwright/test").Locator,
) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  const vp = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 1);
  return box!;
}

test("flagging near the bottom of the stage keeps FeedbackNotePopover and its buttons fully visible inside the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.goto("/");
  await settle(page);

  await page.getByTestId("feedback-flag-toggle").click();
  const dragLayer = page.getByTestId("feedback-drag-layer");
  await expect(dragLayer).toBeVisible();

  const stage = (await dragLayer.boundingBox())!;
  const startX = stage.x + stage.width * 0.2;
  const startY = stage.y + stage.height * 0.72;
  const endX = stage.x + stage.width * 0.65;
  const endY = stage.y + stage.height * 0.94;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 6 });
  await page.mouse.up();

  const form = page.getByTestId("feedback-note-form");
  await expectInsideViewport(page, form);
  await expectInsideViewport(page, form.getByRole("button", { name: "Cancel", exact: true }));
  const submitBtn = page.getByTestId("feedback-note-submit");
  await expectInsideViewport(page, submitBtn);

  // Verify the note can actually be submitted without obstruction
  await page.getByTestId("feedback-note-input").fill("Bottom region note");
  await submitBtn.click();
  await expect(form).toBeHidden();
});

test("Notes drawer, FontCombobox dropdown, and YouTube menu stay inside compact viewports", async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto("/");
  await settle(page);

  // 1. Notes drawer
  await page.getByTestId("feedback-list-toggle").click();
  await expectInsideViewport(page, page.getByTestId("feedback-drawer"));
  await page.getByTestId("feedback-list-toggle").click();

  // 2. YouTube menu
  await page.getByTestId("youtube-menu").click();
  await expectInsideViewport(page, page.getByTestId("youtube-menu-thumbnail"));
  await expectInsideViewport(page, page.getByTestId("youtube-menu-seo"));
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("youtube-menu-thumbnail")).toBeHidden();

  // 3. FontCombobox dropdown inside scrollable sidebar
  const fontInput = page.getByTestId("theme-fontDisplay");
  await fontInput.scrollIntoViewIfNeeded();
  await fontInput.click();
  const fontMenu = page.locator("ul[role='listbox']").first();
  await expectInsideViewport(page, fontMenu);
});

test("flagging near the top of the stage keeps FeedbackNotePopover below and inside the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.goto("/");
  await settle(page);

  await page.getByTestId("feedback-flag-toggle").click();
  const dragLayer = page.getByTestId("feedback-drag-layer");
  await expect(dragLayer).toBeVisible();

  const stage = (await dragLayer.boundingBox())!;
  await page.mouse.move(stage.x + stage.width * 0.2, stage.y + stage.height * 0.38);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width * 0.6, stage.y + stage.height * 0.50, { steps: 5 });
  await page.mouse.up();

  const form = page.getByTestId("feedback-note-form");
  await expectInsideViewport(page, form);
  await expectInsideViewport(page, page.getByTestId("feedback-note-submit"));
});
