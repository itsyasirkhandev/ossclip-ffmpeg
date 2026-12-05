// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultTheme, type OverrideDoc } from "@ossclip/core/browser";
import { Inspector } from "../src/Inspector";
import { useEdits } from "../src/useEdits";
import type { SfxLibrarySound, SfxMarker } from "../src/sfxLane";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LIBRARY: SfxLibrarySound[] = [
  { id: "ding", whenToUse: "a point lands", tags: [], gain: 1, packName: "ossclip-starter" },
  { id: "vine-boom", whenToUse: "comedic beat", tags: ["meme"], gain: 0.8, packName: "my-pack" },
];

/** The Inspector with a real reducer behind it — Inspector.test.ts' Harness,
 * narrowed to the props the SFX panel reads. */
function PanelHarness({
  marker,
  initialSfx,
  onDocChange,
  wordAtPlayhead = () => 2,
  sfxEnabled = true,
}: {
  marker: SfxMarker | null;
  initialSfx?: OverrideDoc["sfx"];
  onDocChange?: (doc: OverrideDoc) => void;
  wordAtPlayhead?: () => number | null;
  sfxEnabled?: boolean;
}) {
  const edits = useEdits();
  React.useEffect(() => {
    if (initialSfx) {
      edits.load({ theme: {}, scenes: {}, captions: {}, splits: [], cuts: [], sfx: initialSfx });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  React.useEffect(() => {
    onDocChange?.(edits.doc);
  });
  return React.createElement(Inspector, {
    selection: null,
    cue: null,
    frame: { width: 1080, height: 1920 },
    allSceneIds: [],
    edits,
    onSelect: () => {},
    resolvedTheme: defaultTheme,
    onVideoPreview: vi.fn(),
    sfxMarker: marker,
    sfxLibrary: LIBRARY,
    sfxEnabled,
    sfxWordAtPlayhead: wordAtPlayhead,
  });
}

const plannedMarker: SfxMarker = {
  key: "ding@2",
  kind: "planned",
  soundId: "ding",
  word: 2,
  gain: 1,
  muted: false,
  atSec: 2,
  planned: { soundId: "ding", word: 2 },
};

describe("Inspector — the selected sound effect (Phase 4)", () => {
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
    vi.unstubAllGlobals();
  });

  const mount = async (props: Parameters<typeof PanelHarness>[0]) => {
    await act(async () => {
      root.render(React.createElement(PanelHarness, props));
    });
  };

  const find = <T extends HTMLElement>(testid: string): T =>
    container.querySelector<T>(`[data-testid="${testid}"]`)!;

  it("offers every INSTALLED sound, level-agnostic — a user choice outranks the model's gate", async () => {
    await mount({ marker: plannedMarker });
    const select = find<HTMLSelectElement>("sfx-sound");
    // The meme-tagged sound is offered on a `normal` production: the level
    // gate prices the MODEL's plan, not the user's swap (Phase 3 doctrine).
    expect([...select.options].map((o) => o.value)).toEqual(["ding", "vine-boom"]);
    expect(select.value).toBe("ding");
  });

  it("keeps a sound the library no longer has selectable rather than blank", async () => {
    await mount({ marker: { ...plannedMarker, soundId: "gone", key: "gone@2" } });
    const select = find<HTMLSelectElement>("sfx-sound");
    expect(select.value).toBe("gone");
    expect(select.options[0]!.textContent).toContain("not in the library");
  });

  it("swapping the sound writes soundId under the PLAN's key", async () => {
    const docs: OverrideDoc[] = [];
    await mount({ marker: plannedMarker, onDocChange: (d) => docs.push(d) });
    const select = find<HTMLSelectElement>("sfx-sound");
    await act(async () => {
      select.value = "vine-boom";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(docs.at(-1)!.sfx).toEqual({ edits: { "ding@2": { soundId: "vine-boom" } }, added: [] });
  });

  it("the gain slider writes a placement gain, coalesced into one undo step", async () => {
    const docs: OverrideDoc[] = [];
    await mount({ marker: plannedMarker, onDocChange: (d) => docs.push(d) });
    const slider = find<HTMLInputElement>("sfx-gain-slider");
    expect(slider.min).toBe("0");
    expect(slider.max).toBe("2");
    await act(async () => {
      // Through the NATIVE setter, then `input` — cover-panel.test.ts's
      // `setInputValue` rule: React reads a controlled input's value through
      // that descriptor, so a plain assignment never lands.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(slider, "1.5");
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(docs.at(-1)!.sfx).toEqual({ edits: { "ding@2": { gain: 1.5 } }, added: [] });
  });

  it("deleting a PLANNED placement mutes it — the plan is rewritten every run", async () => {
    const docs: OverrideDoc[] = [];
    await mount({ marker: plannedMarker, onDocChange: (d) => docs.push(d) });
    // The planned placement's delete IS the mute button — there is no
    // separate `sfx-delete` on this branch.
    expect(container.querySelector('[data-testid="sfx-delete"]')).toBeNull();
    await act(async () => {
      find("sfx-mute").click();
    });
    expect(docs.at(-1)!.sfx).toEqual({ edits: { "ding@2": { muted: true } }, added: [] });
  });

  it("a muted placement offers Restore, which deletes the key", async () => {
    const docs: OverrideDoc[] = [];
    await mount({
      marker: { ...plannedMarker, muted: true },
      initialSfx: { edits: { "ding@2": { muted: true } }, added: [] },
      onDocChange: (d) => docs.push(d),
    });
    expect(container.querySelector('[data-testid="sfx-mute"]')).toBeNull();
    await act(async () => {
      find("sfx-restore").click();
    });
    expect(docs.at(-1)!.sfx).toBeUndefined();
  });

  it("deleting an ADDED placement splices it out — no ghost to restore", async () => {
    const docs: OverrideDoc[] = [];
    await mount({
      marker: {
        key: "pop-1",
        kind: "added",
        soundId: "pop",
        word: 1,
        gain: 1,
        muted: false,
        atSec: 1,
      },
      initialSfx: { edits: {}, added: [{ id: "pop-1", soundId: "pop", word: 1 }] },
      onDocChange: (d) => docs.push(d),
    });
    expect(container.querySelector('[data-testid="sfx-mute"]')).toBeNull();
    await act(async () => {
      find("sfx-delete").click();
    });
    expect(docs.at(-1)!.sfx).toBeUndefined();
  });

  it("the preview button plays the audio ROUTE for the selected sound", async () => {
    const play = vi.fn();
    const created: string[] = [];
    vi.stubGlobal(
      "Audio",
      class {
        constructor(src: string) {
          created.push(src);
        }
        play = play;
      },
    );
    await mount({ marker: { ...plannedMarker, soundId: "vine-boom" } });
    await act(async () => {
      find("sfx-preview").click();
    });
    // The id, never a path: the server resolves the file from its own library.
    expect(created).toEqual(["/api/sfx/audio?id=vine-boom"]);
    expect(play).toHaveBeenCalled();
  });
});

describe("Inspector — adding a sound (Phase 4)", () => {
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

  const mount = async (props: Parameters<typeof PanelHarness>[0]) => {
    await act(async () => {
      root.render(React.createElement(PanelHarness, props));
    });
  };

  it("offers the palette on the no-selection panel when the production HAS a plan", async () => {
    await mount({ marker: null });
    expect(container.querySelector('[data-testid="sfx-add-section"]')).not.toBeNull();
  });

  it("offers NO palette on a production planned without --sfx", async () => {
    // produce only applies the override layer when a plan exists, so an add
    // here would promise an effect no render plays.
    await mount({ marker: null, sfxEnabled: false });
    expect(container.querySelector('[data-testid="sfx-add-section"]')).toBeNull();
  });

  it("adds at the playhead's WORD, with a minted id", async () => {
    const docs: OverrideDoc[] = [];
    await mount({ marker: null, wordAtPlayhead: () => 3, onDocChange: (d) => docs.push(d) });
    const select = container.querySelector<HTMLSelectElement>('[data-testid="sfx-add-sound"]')!;
    await act(async () => {
      select.value = "vine-boom";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="sfx-add"]')!.click();
    });
    expect(docs.at(-1)!.sfx).toEqual({
      edits: {},
      added: [{ id: "vine-boom-3", soundId: "vine-boom", word: 3 }],
    });
  });

  it("refuses out loud when no word sits under the playhead", async () => {
    const docs: OverrideDoc[] = [];
    await mount({ marker: null, wordAtPlayhead: () => null, onDocChange: (d) => docs.push(d) });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="sfx-add"]')!.click();
    });
    // Nothing written — a placement is anchored to a word, never to a guess.
    expect(docs.at(-1)!.sfx).toBeUndefined();
    expect(container.querySelector('[data-testid="sfx-add-refused"]')).not.toBeNull();
  });
});
