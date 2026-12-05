// @vitest-environment jsdom
import React, { act } from "react";
import { describe, expect, it } from "vitest";
import { livePreviewMap, previewClockMappers, TimeMap, type CaptionLine, type Segment } from "@ossclip/core/browser";
import type { DeleteWordsPlan } from "../src/deleteWords";
import { createSelectionSuite } from "./transcriptPanelSelectionHarness";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TranscriptPanel selection and caption word hide (§59b revisited) — core & delete", () => {
  const ctx = createSelectionSuite();
  const { line, withAnchorless, Harness, word, click, keydown, menu, openDeleteFlyout, hiddenDoc, captionsDoc } = ctx;
  it("click selects one word and shift-click extends the range — both directions", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b", "c", "d"])] }));
    });
    expect(menu()).toBeNull();
    await click(word(1));
    expect(menu()!.textContent).toContain("1 word");
    await click(word(3), true);
    expect(menu()!.textContent).toContain("3 words");
    // Backwards past the anchor: [0, 1], still contiguous.
    await click(word(0), true);
    expect(menu()!.textContent).toContain("2 words");
  });

  it("a word click seeks THROUGH the live-clock mapping — old + revived past a kept pause (step 4 follow-up)", async () => {
    // The real mapping, end to end: produce proposed a 2s pause at source
    // 5..7 and the last render cut it (oldSpans); the user vetoes it, so the
    // player is on the NEW clock while the panel's word times stay on the
    // old one (the pre-retime `appliedCaptionRanges` stream, App.tsx).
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
    expect(clocks).not.toBeNull();
    const m = previewClockMappers(clocks);
    const straddle: CaptionLine = {
      words: [
        { text: "early", start: 3, end: 3.3, srcStart: 3 },
        { text: "late", start: 6, end: 6.3, srcStart: 8 },
      ],
      start: 3,
      end: 6.3,
    };
    const seeks: number[] = [];
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [straddle],
          seekTo: (f: number) => seeks.push(f),
          toPlayerSec: m.toLive,
        }),
      );
    });
    // "late" sits past the revived pause: old output 6 is source 8, which
    // the new clock plays at 8 — the unmapped seek (ceil(6 × 30) = 180)
    // landed exactly the revived 2s early.
    await click(word(1));
    expect(seeks).toEqual([Math.ceil(8 * 30)]);
    // "early" precedes the pause and does not move.
    await click(word(0));
    expect(seeks).toEqual([Math.ceil(8 * 30), Math.ceil(3 * 30)]);
  });

  it("without the mapping the seek is bit-identical to before — the identity default (step 4 follow-up)", async () => {
    const seeks: number[] = [];
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [line(["a", "b", "c"])],
          seekTo: (f: number) => seeks.push(f),
        }),
      );
    });
    await click(word(1));
    // The exact pre-change expression: Math.ceil(w.start * fps).
    expect(seeks).toEqual([Math.ceil(0.3 * 30)]);
  });

  it("shift-click never seeks — extending a selection must not yank the playhead", async () => {
    const seeks: number[] = [];
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [line(["a", "b", "c"])],
          seekTo: (f: number) => seeks.push(f),
        }),
      );
    });
    await click(word(0));
    expect(seeks).toHaveLength(1);
    await click(word(2), true);
    expect(seeks).toHaveLength(1);
  });

  it("Escape clears the selection and closes the menu", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
    });
    await click(word(0));
    expect(menu()).not.toBeNull();
    await keydown("Escape");
    expect(menu()).toBeNull();
  });

  it("Delete hands App a PLAN — SOURCE-keyed words, LIVE text as `was`, prev-end clamp", async () => {
    const plans: DeleteWordsPlan[] = [];
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [line(["a", "b", "c"])],
          onDeleteWords: (p: DeleteWordsPlan) => plans.push(p),
        }),
      );
    });
    await click(word(1));
    await click(word(2), true);
    await keydown("Delete");
    expect(plans).toHaveLength(1);
    // srcStart 11 and 12, never the output starts (0.3/0.6) or positions.
    expect(plans[0]!.words).toEqual([
      { srcStart: 11, was: "b" },
      { srcStart: 12, was: "c" },
    ]);
    expect(plans[0]!.targets).toEqual(["caption", "caption-video"]);
    // The window: clamped to word 0's output end on the left, word 2's end
    // on the right (the deleteWords.ts smeared-start rationale). A plain
    // selection is a ONE-window plan; Delete all is the multi-window shape.
    expect(plans[0]!.windows).toHaveLength(1);
    expect(plans[0]!.windows[0]!.startSec).toBeCloseTo(0.3, 6);
    expect(plans[0]!.windows[0]!.endSec).toBeCloseTo(0.9, 6);
    // The keyboard path named no target — the modal keeps the safe default.
    expect(plans[0]!.defaultTarget).toBeUndefined();
    // The harness's caption-only confirm applied — same keys, live text.
    expect(hiddenDoc()).toEqual({ w11000: { was: "b" }, w12000: { was: "c" } });
    // The gesture consumed the selection.
    expect(menu()).toBeNull();
  });

  it("keyboard Delete on an ALL-HIDDEN selection RESTORES — never a video-cut-only modal", async () => {
    // The toolbar already swaps Delete… for Restore on an all-hidden
    // selection; the keydown path must mirror it. Before this, the key still
    // opened the modal whose only remaining target was the DESTRUCTIVE video
    // cut — preselected and Enter-armed, so the Delete→Enter reflex
    // escalated a recoverable hide into a video cut. (The plan-null no-modal
    // guard itself is deleteWords.test.ts's ground.)
    const plans: DeleteWordsPlan[] = [];
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [line(["a", "b"])],
          onDeleteWords: (p: DeleteWordsPlan) => plans.push(p),
        }),
      );
    });
    await click(word(0));
    await keydown("Delete");
    // First Delete: the normal flow — one plan, and the harness hides the word.
    expect(plans).toHaveLength(1);
    expect(hiddenDoc()).toEqual({ w10000: { was: "a" } });
    // Second Delete on the now all-hidden selection: NO plan, NO modal — the
    // key restores, exactly like the toolbar's Restore.
    await click(word(0));
    await keydown("Delete");
    expect(plans).toHaveLength(1);
    expect(hiddenDoc()).toEqual({});
  });

  it("handled keys never bubble to window — Overlay's global Delete/Escape must not double-fire", async () => {
    // Overlay listens for Delete (delete-scene) and Escape (deselect) on
    // WINDOW; the panel's div-scoped handler does not stop the keydown from
    // bubbling there, so before stopPropagation one Delete opened BOTH the
    // word modal and the scene modal. Only HANDLED keys are stopped: an
    // Escape with nothing selected must still reach Overlay's deselect.
    const seen: string[] = [];
    const spy = (e: KeyboardEvent) => seen.push(e.key);
    window.addEventListener("keydown", spy);
    try {
      await act(async () => {
        ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
      });
      await click(word(0));
      await keydown("Delete"); // handled: selection present
      expect(seen).toEqual([]);
      await click(word(0));
      await keydown("Escape"); // handled: clears the selection
      expect(seen).toEqual([]);
      await keydown("Escape"); // NOT handled: no selection — Overlay's turn
      expect(seen).toEqual(["Escape"]);
    } finally {
      window.removeEventListener("keydown", spy);
    }
  });

  it("a hidden word stays in the transcript, struck through, with the restore hint", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
    });
    await click(word(0));
    // The flyout's Delete + video… item takes the same plan path as the key.
    await openDeleteFlyout();
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-delete"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(hiddenDoc()).toEqual({ w10000: { was: "a" } });
    const w = word(0);
    // The span holds the word and nothing else — the §65 space is a bare
    // text node beside it.
    expect(w.textContent).toBe("a");
    expect(w.style.textDecoration).toBe("line-through");
    expect(w.title).toBe("hidden from captions (select and Restore)");
  });

  it("an all-hidden selection offers Restore, which DELETES the keys", async () => {
    await act(async () => {
      ctx.root.render(React.createElement(Harness, { lines: [line(["a", "b"])] }));
    });
    await click(word(0));
    await keydown("Delete");
    expect(hiddenDoc()).toEqual({ w10000: { was: "a" } });
    // Re-select the hidden word: the bar swaps the Delete ▾ slot for Restore.
    await click(word(0));
    expect(ctx.container.querySelector('[data-testid="transcript-delete-menu"]')).toBeNull();
    expect(ctx.container.querySelector('[data-testid="transcript-delete"]')).toBeNull();
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-restore"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(hiddenDoc()).toEqual({});
    expect(word(0).style.textDecoration).toBe("");
  });

  it("disables Delete…, with a reason, when any selected word has no source anchor (§137)", async () => {
    const plans: DeleteWordsPlan[] = [];
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [withAnchorless()],
          onDeleteWords: (p: DeleteWordsPlan) => plans.push(p),
        }),
      );
    });
    await click(word(0));
    await click(word(1), true);
    await openDeleteFlyout();
    const del = ctx.container.querySelector<HTMLButtonElement>('[data-testid="transcript-delete"]')!;
    expect(del.disabled).toBe(true);
    expect(del.title).toContain("no source anchor");
    // The Delete key takes the same refusal — no plan, nothing written.
    await keydown("Delete");
    expect(plans).toEqual([]);
    expect(hiddenDoc()).toEqual({});
  });

  it("Delete + video… names its target — the plan carries defaultTarget so the modal cannot reopen on the recoverable arm", async () => {
    const plans: DeleteWordsPlan[] = [];
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [line(["a", "b"])],
          onDeleteWords: (p: DeleteWordsPlan) => plans.push(p),
        }),
      );
    });
    await click(word(0));
    await openDeleteFlyout();
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-delete"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(plans).toHaveLength(1);
    expect(plans[0]!.defaultTarget).toBe("caption-video");
    // The window still rides along — the plan is otherwise unchanged.
    expect(plans[0]!.windows).toHaveLength(1);
  });

  it("Delete all appears only when the selection repeats; its caption arm hides every occurrence in one commit", async () => {
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, { lines: [line(["hello", "x", "hello", "mid", "hello"])] }),
      );
    });
    // A once-only word gets no Delete all row.
    await click(word(1));
    await openDeleteFlyout();
    expect(ctx.container.querySelector('[data-testid="transcript-delete-all-menu"]')).toBeNull();
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-delete-menu"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    // "hello" at word 0 occurs twice more (indices 2 and 4).
    await click(word(0));
    await openDeleteFlyout();
    const allMenu = ctx.container.querySelector<HTMLButtonElement>(
      '[data-testid="transcript-delete-all-menu"]',
    )!;
    expect(allMenu).not.toBeNull();
    expect(allMenu.textContent).toContain("Delete all (2)");
    await act(async () => {
      allMenu.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-delete-all"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    // Selection + both occurrences, one hide commit (one undo step), and the
    // gesture consumed the selection.
    expect(hiddenDoc()).toEqual({
      w10000: { was: "hello" },
      w12000: { was: "hello" },
      w14000: { was: "hello" },
    });
    expect(menu()).toBeNull();
  });

  it("Delete all + video… hands App every occurrence's window and preselects the video arm", async () => {
    const plans: DeleteWordsPlan[] = [];
    await act(async () => {
      ctx.root.render(
        React.createElement(Harness, {
          lines: [line(["hello", "x", "hello", "mid", "hello"])],
          onDeleteWords: (p: DeleteWordsPlan) => plans.push(p),
        }),
      );
    });
    await click(word(0));
    await openDeleteFlyout();
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-delete-all-menu"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      ctx.container
        .querySelector<HTMLElement>('[data-testid="transcript-delete-all-video"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(plans).toHaveLength(1);
    expect(plans[0]!.defaultTarget).toBe("caption-video");
    // One window per occurrence — selection first, then the sweep's runs.
    expect(plans[0]!.windows).toHaveLength(3);
    expect(plans[0]!.words).toEqual([
      { srcStart: 10, was: "hello" },
      { srcStart: 12, was: "hello" },
      { srcStart: 14, was: "hello" },
    ]);
  });

});
