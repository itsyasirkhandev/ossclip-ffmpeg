// @vitest-environment jsdom
import React, { act } from "react";
import { describe, expect, it } from "vitest";
import { createSelectionSuite } from "./transcriptPanelSelectionHarness";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TranscriptPanel selection and caption word hide (§59b revisited) — bar & apply-all", () => {
  const ctx = createSelectionSuite();
  const { line, withAnchorless, Harness, word, click, keydown, menu, openDeleteFlyout, rangeDoc, captionsDoc } = ctx;
  it("the bar is anchored INSIDE the body (absolute) and SURVIVES a scroll — no close listener", async () => {
    // Round 3 field bug: the old fixed-position menu closed on the body's
    // scroll event — which the playhead-follow `scrollIntoView` itself
    // fires whenever the followed word left the pane, so the menu could be
    // destroyed within a frame of appearing. Anchoring the bar in CONTENT
    // coordinates (absolute inside the relative body) makes it scroll with
    // its anchor, so no scroll/resize close listener exists at all.
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
    });
    await click(word(0));
    const bar = menu()! as HTMLElement;
    const body = ctx.container.querySelector<HTMLElement>('[data-testid="transcript-body"]')!;
    expect(body.contains(bar)).toBe(true);
    expect(bar.style.position).toBe("absolute");
    await act(async () => {
      body.dispatchEvent(new Event("scroll"));
    });
    expect(menu()).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(menu()).not.toBeNull();
  });

  it("the bar is a horizontal row: Edit · Timing · Delete ▾ · count", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
    });
    await click(word(0));
    const bar = menu()!;
    expect(bar.querySelector('[data-testid="transcript-edit-range"]')).not.toBeNull();
    expect(bar.querySelector('[data-testid="transcript-timing"]')).not.toBeNull();
    expect(bar.querySelector('[data-testid="transcript-delete-menu"]')).not.toBeNull();
    expect(bar.textContent).toContain("1 word");
    // The delete scopes live behind the flyout, closed until asked for.
    expect(bar.querySelector('[data-testid="transcript-hide"]')).toBeNull();
    expect(bar.querySelector('[data-testid="transcript-delete"]')).toBeNull();
  });

  it("Delete ▾ opens the two-row flyout, which closes on selection change", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
    });
    await click(word(0));
    await openDeleteFlyout();
    // Both scopes on offer — the routing itself is each item's own test
    // ("Delete captions hides DIRECTLY…" / "a hidden word stays…").
    expect(ctx.container.querySelector('[data-testid="transcript-hide"]')).not.toBeNull();
    expect(ctx.container.querySelector('[data-testid="transcript-delete"]')).not.toBeNull();
    // A flyout that outlived the selection would offer its rows for words
    // the user is no longer looking at.
    await click(word(1));
    expect(menu()).not.toBeNull();
    expect(ctx.container.querySelector('[data-testid="transcript-hide"]')).toBeNull();
  });

  // The button is offered for ANY selection, and its title names the CAPTIONS
  // the gesture will move — the selection snaps to whole lines, so a two-word
  // selection inside one caption is still one caption (`captionLineTiming`:
  // a caption's on-screen life is its LINE's window).
  it("Timing is offered on a multi-word selection, titled with the CAPTION count", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
    });
    await click(word(0));
    await click(word(1), true);
    const timing = ctx.container.querySelector<HTMLButtonElement>('[data-testid="transcript-timing"]')!;
    expect(timing.disabled).toBe(false);
    expect(timing.title).toBe("Adjust when this caption appears and leaves");
    await click(word(0));
    expect(
      ctx.container.querySelector<HTMLButtonElement>('[data-testid="transcript-timing"]')!.title,
    ).toBe("Adjust when this caption appears and leaves");
    const single = ctx.container.querySelector<HTMLButtonElement>(
      '[data-testid="transcript-timing"]',
    )!;
    expect(single.disabled).toBe(false);
    await act(async () => {
      single.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    // The popover REPLACES the bar at the same anchor (the range editor's
    // swap idiom). Its own behaviors are the timing describe's ground.
    expect(ctx.container.querySelector('[data-testid="transcript-timing-popover"]')).not.toBeNull();
    expect(menu()).toBeNull();
  });

  it("Timing is disabled with the §137 reason on an anchorless single word", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [withAnchorless()] }));
    });
    await click(word(1));
    const timing = ctx.container.querySelector<HTMLButtonElement>('[data-testid="transcript-timing"]')!;
    expect(timing.disabled).toBe(true);
    expect(timing.title).toContain("no source anchor");
  });

  it("clicking another word while the range editor is open CLOSES it — nothing committed", async () => {
    // The round-3 field bug: the popover is anchored to the selection, so a
    // moved selection re-rendered it at the NEW words while it still held
    // its stale capture — Apply then rewrote the PREVIOUS run while
    // visually pointing at the new one. The click must unmount the editor
    // and show the bar for the new selection instead.
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b", "c"])] }));
    });
    await click(word(0));
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(ctx.container.querySelector('[data-testid="transcript-range-edit"]')).not.toBeNull();
    await click(word(1));
    expect(ctx.container.querySelector('[data-testid="transcript-range-edit"]')).toBeNull();
    expect(menu()!.textContent).toContain("1 word");
    expect(rangeDoc()).toEqual([]);
    // Shift-extending is a selection move too — same close.
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await click(word(2), true);
    expect(ctx.container.querySelector('[data-testid="transcript-range-edit"]')).toBeNull();
    expect(menu()!.textContent).toContain("2 words");
    expect(rangeDoc()).toEqual([]);
  });

  it("selection paints ONE continuous yellow band — SQUARE corners, every span filled, no outline", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b", "c"])] }));
    });
    await click(word(0));
    await click(word(1), true);
    for (const i of [0, 1]) {
      // The band color on the span itself.
      expect(word(i).style.background.toLowerCase()).toMatch(/ffe14d|255,\s*225,\s*77/);
      expect(word(i).style.outline).toBe("");
      // The gap between two selected words is a BARE space node (§65), so
      // the band is bridged by a box-shadow — 4px each side, the `word`
      // style's own horizontal padding, so each span's bridge meets its
      // neighbour's. Guarded here because the shadow is the ONLY thing
      // keeping the band continuous: without it the selection re-stripes
      // per word, silently. It paints outside the border box, so unlike the
      // trailing-space-inside-the-span version it costs no layout width
      // (the §65 wrap guard, CI run 32195920547).
      const shadow = word(i).style.boxShadow.toLowerCase();
      expect(shadow).toMatch(/-4px 0(px)? 0(px)? 0(px)? (#ffe14d|rgb\(255,\s*225,\s*77\))/);
      expect(shadow).toMatch(/(^|,\s*)4px 0(px)? 0(px)? 0(px)? (#ffe14d|rgb\(255,\s*225,\s*77\))/);
      // SQUARE corners, and since 2026-08-26 they are load-bearing rather
      // than merely tidy: the playhead marker is a ROUNDED rect now, and the
      // corner is half of what tells "this is the caption being spoken" apart
      // from "these are the words I selected" (`selectedStyle`).
      expect(word(i).style.borderRadius).toBe("0");
    }
    expect(word(2).style.background).toBe("");
    // No stray bridge on an UNSELECTED word — it would paint yellow into the
    // gap beside a word that is not in the band.
    expect(word(2).style.boxShadow).toBe("");
  });

  it("the playhead word wears a ROUNDED-RECT background — a different hue from the band, and no bridge", async () => {
    let fire: ((frame: number) => void) | null = null;
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [line(["a", "b", "c"])],
          onFrame: (f: (frame: number) => void) => {
            fire = f;
          },
        }),
      );
    });
    // Frame 10 at 30fps → t ≈ 0.33s, inside word 1's [0.3, 0.6) window.
    await act(async () => {
      fire!(10);
    });
    // The playing word: a dim-blue rounded rect (the reference screenshot),
    // NOT the underline it used to be — a single-property `textDecoration`
    // clobbered the strike-through on hidden words for as long as the
    // playhead sat on one.
    expect(word(1).style.background.toLowerCase()).toMatch(/2e5cff|46,\s*92,\s*255/);
    expect(word(1).style.borderRadius).toBe("4px");
    expect(word(1).style.textDecoration).toBe("");
    // NO shadow bridge: that trick is selection-only, and bridging here would
    // fuse the spoken word into its neighbours and light up three.
    expect(word(1).style.boxShadow).toBe("");
    // Under the band when the word is also SELECTED — the band's yellow wins,
    // which is what keeps a selection readable as one continuous field.
    await click(word(0));
    await click(word(2), true);
    expect(word(1).style.background.toLowerCase()).toMatch(/ffe14d|255,\s*225,\s*77/);
    expect(word(1).style.borderRadius).toBe("0");
  });

  it("Apply to all (n) on a single word retypes EVERY occurrence, each guarded by its own base", async () => {
    // Two other "hello"s besides the selection; base text diverges so the
    // stored `was` must be each occurrence's BASE, never the live join.
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [line(["hello", "x", "hello", "hello"])],
          baseLines: [line(["helo", "x", "helo", "helo"])],
        }),
      );
    });
    await click(word(0));
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    const all = ctx.container.querySelector<HTMLElement>('[data-testid="transcript-apply-all"]')!;
    // n counts the OTHER occurrences — the selection itself is not one.
    expect(all.textContent).toBe("Apply to all (2)");
    const input = ctx.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="transcript-range-edit"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(
        input,
        "world",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      all.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    // A single token on single words routes through patchCaption semantics —
    // per-word entries, no range entries minted.
    expect(captionsDoc()).toEqual({
      w10000: { text: "world", was: "helo" },
      w12000: { text: "world", was: "helo" },
      w13000: { text: "world", was: "helo" },
    });
    expect(rangeDoc()).toEqual([]);
    expect(menu()).toBeNull();
    expect(ctx.container.querySelector('[data-testid="transcript-range-edit"]')).toBeNull();
  });

  it("Apply to all on a multi-word run writes a range entry per occurrence, selection included", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b", "x", "a", "b"])] }));
    });
    await click(word(0));
    await click(word(1), true);
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    const all = ctx.container.querySelector<HTMLElement>('[data-testid="transcript-apply-all"]')!;
    expect(all.textContent).toBe("Apply to all (1)");
    const input = ctx.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="transcript-range-edit"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(
        input,
        "q r",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      all.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(rangeDoc()).toEqual([
      { fromKey: "w10000", toKey: "w11000", text: "q r", was: "a b" },
      { fromKey: "w13000", toKey: "w14000", text: "q r", was: "a b" },
    ]);
  });

  it("no Apply to all button when the text occurs nowhere else", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b", "c"])] }));
    });
    await click(word(0));
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(ctx.container.querySelector('[data-testid="transcript-apply"]')).not.toBeNull();
    expect(ctx.container.querySelector('[data-testid="transcript-apply-all"]')).toBeNull();
  });
});
