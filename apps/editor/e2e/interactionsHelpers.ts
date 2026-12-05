import { expect, type Locator, type Page } from "@playwright/test";

export const WORKDIR = process.env.OSSCLIP_E2E_WORKDIR!;

export const isPlaying = async (page: Page) =>
  (await page.getByTestId("stage").getAttribute("data-playing")) === "true";

export const playheadFrac = async (page: Page) => {
  const track = (await page.locator("[data-testid='playhead']").locator("..").boundingBox())!;
  const head = (await page.getByTestId("playhead").boundingBox())!;
  return (head.x - track.x) / track.width;
};

export const settle = async (page: Page) => {
  await page.waitForSelector('[data-testid^="timeline-block-"]');
  let prev = "";
  await expect
    .poll(async () => {
      const track = await page.getByTestId("playhead").locator("..").boundingBox();
      const key = JSON.stringify(track);
      const stable = key === prev;
      prev = key;
      return stable;
    })
    .toBe(true);
};

export const selectBlockAt = async (page: Page, block: Locator, frac = 0.65) => {
  const b = (await block.boundingBox())!;
  const ruler = (await page.getByTestId("ruler").boundingBox())!;
  await page.mouse.click(b.x + b.width * frac, ruler.y + ruler.height / 2);
  await block.click({ position: { x: b.width * 0.3, y: b.height / 2 } });
};
