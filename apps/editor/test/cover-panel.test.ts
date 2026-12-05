// @vitest-environment jsdom
import React, { act } from "react";
import { CoverPanel } from "../src/CoverPanel";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  livePreviewMap,
  previewClockMappers,
  TimeMap,
  type Segment,
} from "@ossclip/core/browser";
import type { CoverInfo, PlayheadReading } from "../src/coverPanelUtils";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setInputValue(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const CUTLIST: Segment[] = [
  { kind: "keep", srcIn: 0, srcOut: 10 },
  { kind: "remove", srcIn: 10, srcOut: 20, reason: "pause", confidence: 0.9 },
  { kind: "keep", srcIn: 20, srcOut: 30 },
];

describe("CoverPanel", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  /** `snapped: false` by default — the ordinary case, where the live clock and
   * the last render's agree about the instant (§156's pair contract). */
  const mount = async (
    playheadSec: () => PlayheadReading = () => ({ sec: 0, snapped: false }),
  ): Promise<void> => {
    await act(async () => {
      root.render(React.createElement(CoverPanel, { onClose: () => {}, playheadSec }));
    });
    for (let i = 0; i < 10 && container.querySelectorAll("input, [data-testid]").length < 2; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  };

  const stubGet = (info: CoverInfo): void => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => info })) as unknown as typeof fetch;
  };

  const READY: CoverInfo = {
    status: "ready",
    provenance: {
      text: "SHIP IT",
      textSource: "beatsheet",
      frame: { source: "source", timeSec: 4.2, sourceVideo: "mezzanine.mp4" },
      size: { width: 1080, height: 1920 },
      out: "/tmp/clip.ossclip.cover.jpg",
    },
    outPath: "/tmp/clip.ossclip.cover.jpg",
    imageUrl: "/api/cover/image?ts=123",
    // Empty on purpose: most mounted tests predate the clock conversions and
    // assert pass-through; the conversion tests spread CUTLIST in themselves.
    cutlist: [],
  };

  it("a workdir with nowhere to write shows the reason plainly, no controls", async () => {
    stubGet({
      status: "unavailable",
      reason: "no-destination",
      provenance: null,
      outPath: null,
      imageUrl: null,
      cutlist: [],
    });
    await mount();
    expect(container.querySelector('[data-testid="cover-unavailable"]')?.textContent).toContain(
      "--out",
    );
    expect(container.querySelector('[data-testid="cover-apply-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="cover-text-input"]')).toBeNull();
  });

  it("ready: prefills the headline and the frame source, shows the ?ts-busted image", async () => {
    stubGet(READY);
    await mount();
    expect(
      container.querySelector<HTMLInputElement>('[data-testid="cover-text-input"]')?.value,
    ).toBe("SHIP IT");
    // The persisted timestamp is deliberately NOT prefilled — a blank field is
    // "re-use the still on disk", the path that runs no ffmpeg.
    expect(container.querySelector<HTMLInputElement>('[data-testid="cover-at-input"]')?.value).toBe(
      "",
    );
    expect(
      container.querySelector('[data-testid="cover-from-source"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(container.querySelector<HTMLImageElement>('[data-testid="cover-image"]')?.src).toContain(
      "/api/cover/image?ts=123",
    );
    // A recorded take, so both frame sources are live and there is nothing to
    // explain away.
    expect(
      container.querySelector<HTMLButtonElement>('[data-testid="cover-from-source"]')?.disabled,
    ).toBe(false);
    expect(container.querySelector('[data-testid="cover-from-disabled-note"]')).toBeNull();
  });

  // 2026-08-19: the toggle was offered unconditionally, so on a project with
  // no recorded take the user learned that "Original take" cannot work from a
  // server error after Apply.
  it("no recorded take: the 'original take' option is disabled and says why", async () => {
    stubGet({
      ...READY,
      provenance: {
        ...READY.provenance!,
        frame: { ...READY.provenance!.frame, source: "final", sourceVideo: null },
      },
    });
    await mount();
    expect(
      container.querySelector<HTMLButtonElement>('[data-testid="cover-from-source"]')?.disabled,
    ).toBe(true);
    expect(
      container.querySelector('[data-testid="cover-from-disabled-note"]')?.textContent,
    ).toContain("no record of the original take");
    // The finished video is still selected, and Apply is still a live button:
    // this closes one control, not the panel.
    expect(
      container.querySelector('[data-testid="cover-from-final"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      container.querySelector<HTMLButtonElement>('[data-testid="cover-apply-btn"]')?.disabled,
    ).toBe(false);
  });

  it("no cover on disk yet shows the placeholder and keeps the controls", async () => {
    stubGet({
      status: "ready",
      reason: "never-rendered",
      provenance: null,
      outPath: "/tmp/clip.ossclip.cover.jpg",
      imageUrl: null,
      cutlist: [],
    });
    await mount();
    expect(container.querySelector('[data-testid="cover-placeholder"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="cover-image"]')).toBeNull();
    expect(container.querySelector('[data-testid="cover-apply-btn"]')).not.toBeNull();
    // No provenance at all is the pre-feature workdir: nothing names a take,
    // so the same option is dead here.
    expect(
      container.querySelector<HTMLButtonElement>('[data-testid="cover-from-source"]')?.disabled,
    ).toBe(true);
  });

  it("'use current playhead' fills the seconds field from the getter, at click time", async () => {
    stubGet(READY);
    let now = 4;
    await mount(() => ({ sec: now, snapped: false }));
    now = 17.5;
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-playhead-btn"]')!.click();
    });
    // 17.50, not 4 — the getter is read on the click, so a playhead that moved
    // after the panel opened is the one that lands in the field.
    expect(container.querySelector<HTMLInputElement>('[data-testid="cover-at-input"]')?.value).toBe(
      "17.50",
    );
  });

  it("the playhead's atSec is the RENDERED video's own second under a live re-cut (step 4 follow-up)", async () => {
    // The direction is the REVERSE of the transcript's and the ghosts':
    // those map old → new because they aim gestures at the PLAYER, which
    // plays the new clock under a live veto — but the cover server extracts
    // the `--from final` frame from the FINISHED RENDERED mp4 (cover.ts
    // seeks `timeSec` into it), and that file's timeline is the OLD clock.
    // So App threads `previewClockMappers(liveRecut).fromLive` into this
    // getter: new → source → old, the time the server's chosen video
    // actually has. Unmapped, the grabbed frame sat exactly the revived
    // seconds early.
    const proposal: Segment[] = [
      { srcIn: 0, srcOut: 5, kind: "keep" },
      { srcIn: 5, srcOut: 7, kind: "remove", reason: "pause", confidence: 0.9 },
      { srcIn: 7, srcOut: 10, kind: "keep" },
    ];
    const clocks = livePreviewMap(
      proposal,
      { reasons: { pause: false } },
      [],
      new TimeMap(proposal).spans,
    )!;
    const m = previewClockMappers(clocks);
    stubGet(READY);
    // The live playhead sits at 8s on the NEW clock (source 8, past the
    // revived 2s pause) — App's getter, composed exactly as App composes it.
    await mount(() => ({ sec: m.fromLive(8), snapped: !m.hasOldClockPreimage(8) }));
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-playhead-btn"]')!.click();
    });
    // 6.00: the rendered mp4 (pause cut) plays that same source instant at 6.
    expect(container.querySelector<HTMLInputElement>('[data-testid="cover-at-input"]')?.value).toBe(
      "6.00",
    );
    // Source 8 IS in the render, so whatever else the note says, it does not
    // claim a snap.
    expect(
      container.querySelector('[data-testid="cover-clock-note"]')?.textContent ?? "",
    ).not.toMatch(/isn't in the rendered video yet/i);
  });

  it("an un-snapped playhead on the finished video's own clock shows no note at all", async () => {
    // `--from final` with nothing snapped is the whole no-conversion case: the
    // seconds pass straight through, so there is nothing to explain.
    stubGet({
      ...READY,
      provenance: { ...READY.provenance!, frame: { ...READY.provenance!.frame, source: "final" } },
    });
    await mount(() => ({ sec: 12.5, snapped: false }));
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-playhead-btn"]')!.click();
    });
    expect(container.querySelector<HTMLInputElement>('[data-testid="cover-at-input"]')?.value).toBe(
      "12.50",
    );
    expect(container.querySelector('[data-testid="cover-clock-note"]')).toBeNull();
  });

  // 2026-08-26 (§156, the live-cut half): a playhead parked INSIDE revived
  // material — a proposed removal the user kept — has no frame in the rendered
  // mp4 at all, so `fromLive` clamps to the seam. That clamp used to be
  // silent, and the cover came back cut from the seam frame.
  it("a playhead inside revived material fills the clamped seconds AND says it snapped", async () => {
    const proposal: Segment[] = [
      { srcIn: 0, srcOut: 5, kind: "keep" },
      { srcIn: 5, srcOut: 7, kind: "remove", reason: "pause", confidence: 0.9 },
      { srcIn: 7, srcOut: 10, kind: "keep" },
    ];
    // The pause is VETOED, so the live clock plays it back and the render's
    // clock has no preimage for anything inside it.
    const clocks = livePreviewMap(
      proposal,
      { reasons: { pause: false } },
      [],
      new TimeMap(proposal).spans,
    )!;
    const m = previewClockMappers(clocks);
    stubGet(READY);
    // Live 6s = source 6s, the middle of the revived pause.
    await mount(() => ({ sec: m.fromLive(6), snapped: !m.hasOldClockPreimage(6) }));
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-playhead-btn"]')!.click();
    });
    // The clamped value still lands in the field — the seam frame is the only
    // one that exists to grab — but under the sentence.
    expect(container.querySelector<HTMLInputElement>('[data-testid="cover-at-input"]')?.value).toBe(
      "5.00",
    );
    const note = container.querySelector('[data-testid="cover-clock-note"]')?.textContent ?? "";
    expect(note).toMatch(/isn't in the rendered video yet/i);
    expect(note).toContain("5.00s");
    expect(note).toMatch(/until the next render/i);
  });

  it("a bad seconds field blocks Apply instead of seeking to zero", async () => {
    stubGet(READY);
    await mount();
    const field = container.querySelector<HTMLInputElement>('[data-testid="cover-at-input"]')!;
    await act(async () => {
      setInputValue(field, "-3");
    });
    expect(container.querySelector('[data-testid="cover-at-error"]')).not.toBeNull();
    expect(
      container.querySelector<HTMLButtonElement>('[data-testid="cover-apply-btn"]')?.disabled,
    ).toBe(true);
  });

  it("a failed regenerate shows the server's message VERBATIM", async () => {
    global.fetch = vi.fn(async (_url: string, init?: { method?: string }) => {
      if (init?.method === "POST") {
        return { ok: true, json: async () => ({ ok: false, error: "no frame at 90.0s of clip.mp4" }) };
      }
      return { ok: true, json: async () => READY };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-apply-btn"]')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container.querySelector('[data-testid="cover-error"]')?.textContent).toBe(
      "no frame at 90.0s of clip.mp4",
    );
  });

  it("a successful Apply swaps in the fresh image and shows the server's notes", async () => {
    const bodies: unknown[] = [];
    global.fetch = vi.fn(async (_url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        bodies.push(JSON.parse(init.body!));
        return {
          ok: true,
          json: async () => ({
            ok: true,
            provenance: { ...READY.provenance, text: "SHIP IT NOW" },
            notes: ["▸ headline trimmed to 9 words: \"SHIP IT NOW\""],
            imageUrl: "/api/cover/image?ts=456",
          }),
        };
      }
      return { ok: true, json: async () => READY };
    }) as unknown as typeof fetch;
    await mount();
    const field = container.querySelector<HTMLInputElement>('[data-testid="cover-text-input"]')!;
    await act(async () => {
      setInputValue(field, "SHIP IT NOW");
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-apply-btn"]')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(bodies).toEqual([{ text: "SHIP IT NOW", from: "source" }]);
    expect(container.querySelector<HTMLImageElement>('[data-testid="cover-image"]')?.src).toContain(
      "ts=456",
    );
    expect(container.querySelector('[data-testid="cover-notes"]')?.textContent).toContain("trimmed");
    expect(container.querySelector('[data-testid="cover-error"]')).toBeNull();
  });

  // 2026-08-25: the button captured the playhead in output time while a
  // `--from source` field spends in source time — the same number, two clocks
  // (handoff-cover-panel §1). The panel now converts at the gesture.
  it("'use current playhead' with the original take selected spends on the SOURCE clock", async () => {
    stubGet({ ...READY, cutlist: CUTLIST });
    await mount(() => ({ sec: 15, snapped: false }));
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-playhead-btn"]')!.click();
    });
    // Output 15s = 5s into the second kept span = source 25s.
    expect(container.querySelector<HTMLInputElement>('[data-testid="cover-at-input"]')?.value).toBe(
      "25.00",
    );
    expect(
      container.querySelector('[data-testid="cover-clock-note"]')?.textContent,
    ).toMatch(/15\.0.*finished.*25\.0.*original take/i);
  });

  it("toggling final → source re-expresses a filled field on the new clock", async () => {
    stubGet({
      ...READY,
      cutlist: CUTLIST,
      provenance: { ...READY.provenance!, frame: { ...READY.provenance!.frame, source: "final" } },
    });
    await mount();
    const field = container.querySelector<HTMLInputElement>('[data-testid="cover-at-input"]')!;
    await act(async () => {
      setInputValue(field, "15");
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-from-source"]')!.click();
    });
    expect(field.value).toBe("25.00");
    expect(
      container.querySelector('[data-testid="cover-clock-note"]')?.textContent,
    ).toMatch(/15\.0.*finished.*25\.0.*original take/i);
    expect(
      container.querySelector('[data-testid="cover-from-source"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
  });

  // 2026-08-25 (handoff-cover-panel §3): before Preview, every diagnostic
  // attempt destroyed the previous cover, so "wrong frame" and "nothing
  // happened" were indistinguishable from the UI.
  it("Preview shows the one-off frame under a badge, never touching the saved cover; Apply clears it", async () => {
    const posts: Array<{ url: string; body: unknown }> = [];
    global.fetch = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        posts.push({ url, body: JSON.parse(init.body!) });
        if (url === "/api/cover/preview") {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              notes: ["▸ one-off --out: this project's own cover was NOT updated"],
              previewImageUrl: "/api/cover/preview-image?ts=42",
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            ok: true,
            provenance: READY.provenance,
            notes: [],
            imageUrl: "/api/cover/image?ts=456",
          }),
        };
      }
      return { ok: true, json: async () => READY };
    }) as unknown as typeof fetch;
    await mount();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-preview-btn"]')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    // The same body as Apply — text/atSec/from and never a path — aimed at
    // the preview endpoint. The server derives the one-off destination.
    expect(posts).toEqual([{ url: "/api/cover/preview", body: { from: "source" } }]);
    // The one-off frame IN PLACE of the cover, and a badge saying it is not
    // the saved cover — the disclosure the one-off note also carries.
    expect(container.querySelector<HTMLImageElement>('[data-testid="cover-image"]')?.src).toContain(
      "/api/cover/preview-image?ts=42",
    );
    expect(
      container.querySelector('[data-testid="cover-preview-badge"]')?.textContent,
    ).toContain("Preview (not saved)");
    expect(container.querySelector('[data-testid="cover-notes"]')?.textContent).toContain("one-off");
    // A real Apply replaces the preview with the freshly SAVED cover.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-apply-btn"]')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container.querySelector('[data-testid="cover-preview-badge"]')).toBeNull();
    expect(container.querySelector<HTMLImageElement>('[data-testid="cover-image"]')?.src).toContain(
      "/api/cover/image?ts=456",
    );
  });

  // Tasks 2+3 review: the note survived a manual retype, describing a number
  // the field no longer held.
  it("typing in the seconds field clears the conversion note — it describes a number no longer there", async () => {
    stubGet({ ...READY, cutlist: CUTLIST });
    await mount(() => ({ sec: 15, snapped: false }));
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-playhead-btn"]')!.click();
    });
    expect(container.querySelector('[data-testid="cover-clock-note"]')).not.toBeNull();
    const field = container.querySelector<HTMLInputElement>('[data-testid="cover-at-input"]')!;
    await act(async () => {
      setInputValue(field, "7");
    });
    expect(container.querySelector('[data-testid="cover-clock-note"]')).toBeNull();
  });

  it("a successful Apply KEEPS the seconds it used — the field is the record, not a blank", async () => {
    const bodies: unknown[] = [];
    global.fetch = vi.fn(async (_url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === "POST") {
        bodies.push(JSON.parse(init.body!));
        return {
          ok: true,
          json: async () => ({
            ok: true,
            provenance: READY.provenance,
            notes: [],
            imageUrl: "/api/cover/image?ts=789",
          }),
        };
      }
      return { ok: true, json: async () => READY };
    }) as unknown as typeof fetch;
    await mount();
    const field = container.querySelector<HTMLInputElement>('[data-testid="cover-at-input"]')!;
    await act(async () => {
      setInputValue(field, "9.5");
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="cover-apply-btn"]')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(bodies).toEqual([{ atSec: 9.5, from: "source" }]);
    // The frame just applied stays visible and iterable — nudging it to 9.6 is
    // an edit to a number, not an archaeology dig (handoff problem 2).
    expect(field.value).toBe("9.5");
  });
});
