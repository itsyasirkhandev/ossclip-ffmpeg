// @vitest-environment jsdom
import React, { act } from "react";
import { describe, expect, it } from "vitest";
import type { CaptionLine } from "@ossclip/core/browser";
import type { DeleteWordsPlan } from "../src/deleteWords";
import { createSelectionSuite } from "./transcriptPanelSelectionHarness";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TranscriptPanel selection and caption word hide (§59b revisited) — range edits & captions", () => {
  const ctx = createSelectionSuite();
  const { line, withAnchorless, Harness, word, click, keydown, menu, openDeleteFlyout, hiddenDoc, rangeDoc, captionsDoc } = ctx;
  it("Edit on a multi-word selection opens the prefilled range editor; commit writes patchCaptionRange with the endpoints' srcStarts and the joined was", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b", "c"])] }));
    });
    await click(word(0));
    await click(word(2), true);
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    const input = ctx.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="transcript-range-edit"]',
    )!;
    expect(input).not.toBeNull();
    // Prefilled with the NFC-joined live run text — also the stored `was`.
    expect(input.value).toBe("a b c");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(input, "hello world");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.activeElement).toBe(input);
    // Plain Enter commits. Blur deliberately does NOT any more (2026-08-18):
    // the popover carries Apply/Cancel buttons, and a blur-commit would fire
    // on the way to pressing Cancel.
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });
    // Keyed by the ENDPOINTS' source starts (srcStart 10 and 12), never by
    // panel indices or output times.
    expect(rangeDoc()).toEqual([
      { fromKey: "w10000", toKey: "w12000", text: "hello world", was: "a b c" },
    ]);
    // The gesture consumed the selection and closed the editor.
    expect(menu()).toBeNull();
    expect(ctx.container.querySelector('[data-testid="transcript-range-edit"]')).toBeNull();
  });

  it("the range editor prefills the LIVE run but stores the BASE-joined run as `was`", async () => {
    // The reducer scrubs every per-word retype inside the interval in the
    // same commit, so the run the apply-time whole-run guard reads IS the
    // base run — capturing the live (post-retype) join as `was` made the
    // guard fail on the very next apply and the rewrite dropped permanently.
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [line(["hello", "b", "c"])],
          // The same anchors, pre-retype text: "hello" was typed over "helo".
          baseLines: [line(["helo", "b", "c"])],
        }),
      );
    });
    await click(word(0));
    await click(word(2), true);
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    const input = ctx.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="transcript-range-edit"]',
    )!;
    // The DRAFT is what the user sees — the live run, retype included.
    expect(input.value).toBe("hello b c");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(input, "x y");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // Commit via the Apply BUTTON this time — the popover's other commit
    // path (its sibling test above commits with Enter).
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-apply"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    // The stored guard is the BASE join.
    expect(rangeDoc()).toEqual([
      { fromKey: "w10000", toKey: "w12000", text: "x y", was: "helo b c" },
    ]);
  });

  /** Type into the open range editor and press Enter to commit (blur no
   * longer commits — the popover has explicit Apply/Cancel buttons). */
  const commitRangeDraft = async (value: string) => {
    const input = ctx.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="transcript-range-edit"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(
        input,
        value,
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });
  };

  it("Edit on a SINGLE word opens the range editor — a multi-token draft SPLITS the word", async () => {
    // The field case (2026-08-18): whisper merges a terminal ۔ and the next
    // token into one word; splitting it is a one-word range edit.
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "merged.b"])] }));
    });
    await click(word(1));
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    const input = ctx.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="transcript-range-edit"]',
    )!;
    expect(input.value).toBe("merged.b");
    await commitRangeDraft("merged. b");
    // fromKey === toKey — the core's single-word run.
    expect(rangeDoc()).toEqual([
      { fromKey: "w11000", toKey: "w11000", text: "merged. b", was: "merged.b" },
    ]);
    expect(captionsDoc()).toEqual({});
  });

  it("Edit on a single word committing ONE token stays a 1:1 retype — no range entry minted", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "helo"])] }));
    });
    await click(word(1));
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await commitRangeDraft("hello");
    expect(rangeDoc()).toEqual([]);
    expect(captionsDoc()).toEqual({ w11000: { text: "hello", was: "helo" } });
  });

  /**
   * The two caption layers guard differently, and the one-token Edit route
   * writes to the STRICTER one (2026-08-19 review). `applyCaptionRangeEdits`
   * normalizes both sides of its whole-run comparison; `applyCaptionEdits`
   * compares raw (`w.text !== edit.was`). Storing the NFC join on the
   * per-word route therefore minted an entry that can never match a
   * decomposed word — it reverts on the next apply and the "could not be
   * placed" banner fires, on the exact text this file normalizes its search
   * box for.
   */
  it("a one-token Edit on a DECOMPOSED word stores the word's RAW text as `was`", async () => {
    // One glyph, two encodings: composed آ (U+0622) vs alef + madda
    // (U+0627 U+0653). Escapes, never literals — a literal lets any tool
    // that normalizes on save rewrite this test into a tautology.
    const decomposed = "\u0627\u0653\u0645";
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", decomposed])] }));
    });
    await click(word(1));
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await commitRangeDraft("x");
    expect(rangeDoc()).toEqual([]);
    // VERBATIM the caption word's own bytes — what core will compare against.
    expect(captionsDoc()).toEqual({ w11000: { text: "x", was: decomposed } });
    expect(captionsDoc().w11000.was).not.toBe(decomposed.normalize("NFC"));
  });

  it("Apply to all on a decomposed word stores the RAW base for EVERY occurrence", async () => {
    // The bulk route lands in `patchCaptionAllOccurrences` — the same
    // per-word layer, so the same raw-`was` rule, for the selection's own
    // entry AND for each occurrence the sweep found.
    const decomposed = "\u0627\u0653\u0645";
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", decomposed, "b", decomposed])] }));
    });
    await click(word(1));
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit-range"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    const draft = ctx.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="transcript-range-edit"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(
        draft,
        "x",
      );
      draft.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-apply-all"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(rangeDoc()).toEqual([]);
    expect(captionsDoc()).toEqual({
      w11000: { text: "x", was: decomposed },
      w13000: { text: "x", was: decomposed },
    });
  });

  /**
   * The bar and the retype box share one anchor, and the bar is NOT a
   * backdrop-covered menu: left on screen over an open input, its Delete
   * item blurred the box — committing the retype through `onBlur` — and
   * opened the delete confirm in the same click (2026-08-19 review).
   */
  it("the selection bar is GONE while the retype box is open", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["alpha", "beta"])] }));
    });
    await click(word(1));
    expect(menu()).not.toBeNull();
    await act(async () => {
      word(1).dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    });
    expect(ctx.container.querySelector('[data-testid="transcript-edit"]')).not.toBeNull();
    expect(menu()).toBeNull();
    // Escape closes the box; the selection — and with it the bar — survives.
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-edit"]')!
        .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(menu()).not.toBeNull();
  });

  it("click seeks with CEIL — the quantized playhead may not land in the PREVIOUS word", async () => {
    const seeks: number[] = [];
    // 50ms words (the degenerate-ASR repair shape): word 1 starts at 0.05s,
    // 0.05 * 30fps = 1.5 — round() would seek frame 1 (t = 0.033s, inside
    // word 0) and box the neighbour; ceil() seeks frame 2 (t = 0.067s).
    const cramped: CaptionLine = {
      words: [
        { text: "a", start: 0, end: 0.05, srcStart: 10 },
        { text: "b", start: 0.05, end: 0.1, srcStart: 10.05 },
      ],
      start: 0,
      end: 0.1,
    };
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [cramped],
          seekTo: (f: number) => seeks.push(f),
        }),
      );
    });
    await click(word(1));
    expect(seeks).toEqual([2]);
  });

  it("disables Edit, with a reason, when any selected word has no source anchor (§137)", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [withAnchorless()] }));
    });
    await click(word(0));
    await click(word(1), true);
    const btn = ctx.container.querySelector<HTMLButtonElement>(
      '[data-testid="transcript-edit-range"]',
    )!;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toContain("no source anchor");
  });

  it("clears the selection when the word COUNT changes — the positional-index caveat", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b", "c"])] }));
    });
    await click(word(2));
    expect(menu()).not.toBeNull();
    // A completed render swapping in lines with a different word count is
    // exactly the swap the `editing.index` caveat documents; a kept range
    // would highlight (or Delete) different words than the user selected.
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
    });
    expect(menu()).toBeNull();
  });

  it("Delete captions hides DIRECTLY — live text as `was`, no plan, no modal", async () => {
    // The menu names the caption-only scope on the item itself (2026-08-18),
    // so the modal's caption/video decision is reserved for the Delete +
    // video… item — this one writes the hide layer straight away.
    const plans: DeleteWordsPlan[] = [];
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [line(["hello", "b"])],
          // Diverged base: the hide layer applies AFTER retypes, so `was`
          // must be the LIVE text, never the base.
          baseLines: [line(["helo", "b"])],
          onDeleteWords: (p: DeleteWordsPlan) => plans.push(p),
        }),
      );
    });
    await click(word(0));
    await openDeleteFlyout();
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-hide"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(plans).toEqual([]);
    expect(hiddenDoc()).toEqual({ w10000: { was: "hello" } });
    // The gesture consumed the selection.
    expect(menu()).toBeNull();
  });

  it("disables Delete captions, with the §137 reason, on an anchorless selection", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [withAnchorless()] }));
    });
    await click(word(0));
    await click(word(1), true);
    await openDeleteFlyout();
    const hide = ctx.container.querySelector<HTMLButtonElement>('[data-testid="transcript-hide"]')!;
    expect(hide.disabled).toBe(true);
    expect(hide.title).toContain("no source anchor");
  });

});
