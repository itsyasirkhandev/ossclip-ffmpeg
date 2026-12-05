// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyOverrides,
  defaultTheme,
  type OverrideDoc,
  type SceneCue,
} from "@ossclip/core/browser";
import { Inspector } from "../src/Inspector";
import { useEdits } from "../src/useEdits";
import { graphicCue, Harness, takeCue } from "./inspectorTestHarness";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Field report 2026-08-07: selecting a TerminalMock `window-N` showed the
 * element panel with NO text control at all (only Scale/X/Y/Reset/Delete) —
 * `elementTextOf` refused windows outright, and the window's lines carry no
 * per-line edit ids to fall back on. A window now edits as a multiline
 * TEXTAREA (one row per terminal line) committing through
 * `buildArrayPatch`'s window arm on every change, like every other field.
 */
describe("Inspector — TerminalMock window-N text edits via a textarea (field report 2026-08-07)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const terminalCue: SceneCue = {
    id: "scene-0",
    kind: "graphic",
    layout: "lower-third",
    component: "TerminalMock",
    props: { windows: [{ title: "terminal-01", lines: ["$ run", "ok"] }], fanOut: "OUTPUT ×1" },
    startSec: 0,
    endSec: 30,
  };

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
  });

  it("renders the window's lines newline-joined in a TEXTAREA, not the single-line input", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "scene-0", elementId: "window-0" },
          cue: terminalCue,
        }),
      );
    });
    const field = container.querySelector<HTMLTextAreaElement>('[data-testid="element-text"]')!;
    expect(field).not.toBeNull();
    expect(field.tagName).toBe("TEXTAREA");
    expect(field.value).toBe("$ run\nok");
  });

  it("commits an edit through buildArrayPatch's window arm — newline per line, title untouched", async () => {
    let doc: OverrideDoc | undefined;
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "scene-0", elementId: "window-0" },
          cue: terminalCue,
          onDocChange: (d) => {
            doc = d;
          },
        }),
      );
    });
    const field = container.querySelector<HTMLTextAreaElement>('[data-testid="element-text"]')!;
    const setValue = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setValue.call(field, "$ build\n$ ship\ndone");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(doc?.scenes["scene-0"]?.props?.windows).toEqual([
      { title: "terminal-01", lines: ["$ build", "$ ship", "done"] },
    ]);
  });

  it("a plain top-level string prop still gets the single-line INPUT — the textarea is windows-only", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "scene-0", elementId: "title" },
        }),
      );
    });
    const field = container.querySelector<HTMLInputElement>('[data-testid="element-text"]')!;
    expect(field.tagName).toBe("INPUT");
    expect(field.value).toBe("SHIP IT");
  });
});

describe("Inspector — destructive/mutating buttons blur on click (PLAN 2026-08-04 Task 2, bug 4)", () => {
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
  });

  it("delete-scene: the click hides the scene and blurs — the panel swap is App's remap now", async () => {
    await act(async () => {
      root.render(React.createElement(Harness, { selection: { sceneId: "scene-0", elementId: null } }));
    });
    const btn = container.querySelector<HTMLButtonElement>('[data-testid="delete-scene"]')!;
    expect(btn).not.toBeNull();
    btn.focus();
    expect(document.activeElement).toBe(btn);
    await act(async () => {
      btn.click();
    });
    // Since the 2026-08-31 redesign the Inspector no longer branches on
    // `hidden` itself — a hidden selection is remapped by App onto the
    // covering take (which carries the Restore chip), so in this harness the
    // panel stays mounted. The button's own blur contract still holds.
    expect(document.activeElement).toBe(document.body);
  });

  it("reset-element: the SAME button survives the re-render, and must lose focus explicitly", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, { selection: { sceneId: "scene-0", elementId: "title" } }),
      );
    });
    const btn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Reset element",
    )!;
    expect(btn).toBeTruthy();
    btn.focus();
    expect(document.activeElement).toBe(btn);
    await act(async () => {
      btn.click();
    });
    // Without the fix this assertion is exactly where it fails: React
    // reuses the identical node (same position, same type — only the
    // element's `scale` changed), so the button is still mounted and would
    // still hold focus if its own click handler didn't blur it.
    expect(container.contains(btn)).toBe(true);
    expect(document.activeElement).toBe(document.body);
  });

  it("delete-element: blurs, dispatches hideElement, and drops the selection to the scene (not to nothing) (PLAN Task 2)", async () => {
    let doc: OverrideDoc | undefined;
    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "scene-0", elementId: "title" },
          onSelect,
          onDocChange: (d) => {
            doc = d;
          },
        }),
      );
    });
    const btn = container.querySelector<HTMLButtonElement>('[data-testid="delete-element"]')!;
    expect(btn).not.toBeNull();
    btn.focus();
    expect(document.activeElement).toBe(btn);
    await act(async () => {
      btn.click();
    });
    // Unlike delete-scene, this click does NOT unmount the button: the
    // element branch is gated on `selection?.elementId` (a prop this
    // Harness — like the real App.tsx — holds separately from `edits.doc`),
    // and `onSelect(null)` only updates that prop in the real app, where
    // App's own `setSelection` re-renders Inspector with a different
    // `selection`. This static-selection Harness can't reproduce that
    // second hop, so the SAME button survives its own click here — the
    // blur assertion below is exactly the non-vacuous case the reset-element
    // test above already established the pattern for.
    expect(container.contains(btn)).toBe(true);
    expect(document.activeElement).toBe(document.body);
    expect(doc?.scenes["scene-0"]?.elements?.title).toEqual({ hidden: true });
    // Drops to the SCENE, not to nothing — lands the user on the very panel
    // ("Hidden elements" Restore, tested below) that now offers a way back.
    expect(onSelect).toHaveBeenCalledWith({ sceneId: "scene-0", elementId: null });
  });

  // No dedicated cut-chunk/restore-chunk blur tests here (fix wave Minor
  // (b), PLAN 2026-08-04 Task 4c): BOTH always swap the whole panel to a
  // different view shape on click (cut-chunk → the Restore view;
  // restore-chunk → back to the normal take/scene view), exactly like
  // delete-scene above — there is no way to construct a version of either
  // where the SAME button survives its own click, so a dedicated test could
  // only ever repeat delete-scene's own already-acknowledged non-discriminating
  // assertion under a different name. Their functional behavior (the button
  // disappearing, the OTHER view's button appearing) is covered by the
  // "Inspector — user cuts" describe block below.
});

const graphicCueWithHiddenElement: SceneCue = {
  ...graphicCue,
  elements: { title: { scale: 1.4 }, eyebrow: { hidden: true } },
};

describe("Inspector — the SCENE panel's hidden-elements Restore list (PLAN Task 2)", () => {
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
  });

  it("lists a hidden element by id, alongside the scene's other controls (not instead of them)", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "scene-0", elementId: null },
          cue: graphicCueWithHiddenElement,
        }),
      );
    });
    expect(container.querySelector('[data-testid="restore-element-eyebrow"]')).not.toBeNull();
    // Not the exclusive ghost/marked-for-removal view — the scene itself is
    // live, only one of its elements is hidden.
    expect(container.querySelector('[data-testid="delete-scene"]')).not.toBeNull();
  });

  it("nothing rendered when no element on this cue is hidden", async () => {
    await act(async () => {
      root.render(
        React.createElement(Harness, { selection: { sceneId: "scene-0", elementId: null } }),
      );
    });
    expect(container.querySelector('[data-testid^="restore-element-"]')).toBeNull();
  });

  it("Restore blurs and dispatches restoreElement, deleting only the hidden key", async () => {
    let doc: OverrideDoc | undefined;
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "scene-0", elementId: null },
          cue: graphicCueWithHiddenElement,
          // A REAL doc entry to restore — the `cue` prop above is display-only
          // (see the Harness's own doc comment on `initialScenes`).
          initialScenes: { "scene-0": { elements: { eyebrow: { hidden: true } } } },
          onDocChange: (d) => {
            doc = d;
          },
        }),
      );
    });
    const btn = container.querySelector<HTMLButtonElement>('[data-testid="restore-element-eyebrow"]')!;
    expect(btn).not.toBeNull();
    btn.focus();
    expect(document.activeElement).toBe(btn);
    await act(async () => {
      btn.click();
    });
    expect(document.activeElement).toBe(document.body);
    // The hidden key is gone; there was nothing else on this entry to
    // survive (no prior nudge), so the whole entry is deleted rather than
    // left as an empty `{}` leftover (review fix wave, bundled minor (a) —
    // an empty entry would still shadow an inherited root nudge on a split
    // half; see `restoreElement`'s own comment in overrides.ts, and its
    // unit tests for the case WITH a prior nudge to preserve).
    expect(doc?.scenes["scene-0"]?.elements?.eyebrow).toBeUndefined();
    expect("eyebrow" in (doc?.scenes["scene-0"]?.elements ?? {})).toBe(false);
  });

  it("split half: a hidden id inherited from the ROOT dispatches Restore against the ROOT id, not the half's own (silently no-op-ing) entry (review fix wave, Important 1)", async () => {
    let doc: OverrideDoc | undefined;
    // The RESOLVED half cue, exactly as `effectiveOverride` +
    // `applyOverrides` would actually produce it: `elements` merges per id
    // across root/half (unlike `timing`/`hidden`, which are excluded from
    // that inheritance), so the half's own resolved `cue.elements` already
    // shows the root's hidden flag even though nothing was ever written
    // directly onto the half's own doc entry.
    const halfCue: SceneCue = {
      ...takeCue,
      id: "take-0@4000",
      elements: { title: { hidden: true } },
    };
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          selection: { sceneId: "take-0@4000", elementId: null },
          cue: halfCue,
          // The hidden flag lives on the ROOT's own raw doc entry — the
          // half ("take-0@4000") has NO entry of its own at all, which is
          // exactly the shape that made the pre-fix Restore button a silent
          // no-op (it dispatched against the half id and found nothing).
          initialScenes: { "take-0": { elements: { title: { hidden: true } } } },
          onDocChange: (d) => {
            doc = d;
          },
        }),
      );
    });
    const btn = container.querySelector<HTMLButtonElement>('[data-testid="restore-element-title"]')!;
    expect(btn).not.toBeNull();
    await act(async () => {
      btn.click();
    });
    // The ROOT's raw entry lost `hidden` — not the half's (it never had one
    // to lose).
    expect("title" in (doc?.scenes["take-0"]?.elements ?? {})).toBe(false);
    expect(doc?.scenes["take-0@4000"]).toBeUndefined();
  });
});

/**
 * A cue that RE-DERIVES from `edits.doc` on every render, via the same
 * `applyOverrides` call App.tsx's real `live` memo makes — unlike `Harness`
 * above, whose `cue` prop is a fixed fixture the test hands it once. Every
 * other test in this file necessarily proves its claims across TWO static
 * fixtures (a "before" cue and, where needed, an "after" one) because
 * `Harness` can't show a click's effect on the thing it just clicked. This
 * one instead runs the full delete → relist → restore → delist loop through
 * ONE mounted component and ONE re-rendering cue, the seam the review named.
 */
function DynamicHarness({ baseCue }: { baseCue: SceneCue }) {
  const edits = useEdits();
  const [selection, setSelection] = React.useState<{ sceneId: string; elementId: string | null } | null>(
    { sceneId: baseCue.id, elementId: "title" },
  );
  const cue = React.useMemo(() => applyOverrides([baseCue], edits.doc).cues[0]!, [baseCue, edits.doc]);
  return React.createElement(Inspector, {
    selection,
    cue,
    frame: { width: 1080, height: 1920 },
    allSceneIds: [baseCue.id],
    edits,
    onSelect: setSelection,
    resolvedTheme: defaultTheme,
    onVideoPreview: vi.fn(),
  });
}

describe("Inspector — delete → list → restore → delist, through one re-rendering cue (PLAN Task 2 review fix)", () => {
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
  });

  it("Delete element puts it in the scene's Hidden-elements list; Restore takes it back out", async () => {
    await act(async () => {
      root.render(React.createElement(DynamicHarness, { baseCue: graphicCue }));
    });
    // Starts on the element panel — `title` is selected.
    const deleteBtn = container.querySelector<HTMLButtonElement>('[data-testid="delete-element"]')!;
    expect(deleteBtn).not.toBeNull();
    await act(async () => {
      deleteBtn.click();
    });
    // Selection dropped to the scene (per `onSelect`'s own contract), and
    // the resolved cue re-derived through the REAL `edits.doc` now carries
    // the hidden flag — landing the Inspector on the scene panel with the
    // element listed for Restore.
    const restoreBtn = container.querySelector<HTMLButtonElement>('[data-testid="restore-element-title"]')!;
    expect(restoreBtn).not.toBeNull();
    await act(async () => {
      restoreBtn.click();
    });
    // Gone from the list — the SAME re-rendering cue now shows it unhidden.
    expect(container.querySelector('[data-testid="restore-element-title"]')).toBeNull();
  });
});

