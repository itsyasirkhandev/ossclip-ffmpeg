import React from "react";
import {
  clampRedactionRect,
  cutRangeToOldClock,
  defaultFrameStyle,
  FRAME_STYLE_DEFAULTS,
  GRADIENT_DIRECTIONS,
  LayoutSchema,
  parseCssColor,
  REDACTION_STYLES,
  scalarPropControls,
  SceneComponentIdSchema,
  splitRootId,
  WALLPAPER_COUNT,
  wallpaperFile,
  wallpaperThumb,
  type Background,
  type FrameStyle,
  type GradientDirection,
  type Redaction,
  type RedactionStyle,
  type ResolvedRedaction,
  type SceneCue,
  type Theme,
} from "@ossclip/core/browser";
import { clampGraphicRect, graphicSlotFor, layoutSlots } from "@ossclip/renderer/composition";
import type { useEdits } from "./useEdits";
import {
  EMPTY_LUT_MENU,
  GRADE_PRESET_IDS,
  configGradeName,
  effectiveGrade,
  gradeForSource,
  gradeSliderState,
  gradeSourceValue,
  type LutMenu,
} from "./colorPanel";
import { sfxAudioUrl, type SfxLibrarySound, type SfxMarker } from "./sfxLane";
import {
  overlayDefaultDurationSec,
  overlayMediaUrl,
  type OverlayMarker,
  type OverlayTrayRequest,
} from "./overlayLane";
import { handPlacedStartRect } from "./overlayBox";
import { FontCombobox } from "./FontCombobox";
import { type Selection, type VideoPreview } from "./Overlay";
import { buildArrayPatch, elementTextOf } from "./overlayUtils";

/** What planned this video and what it cost (R21 §104) — `/api/usage`'s
 * shape, read straight off the workdir's own artefacts. */
export interface RunInfo {
  usage: {
    totals?: {
      calls: number;
      inputTokens: number;
      outputTokens: number;
      billedUsd: number | null;
      equivalentUsd: number | null;
      anyEstimated: boolean;
      allUnbilled: boolean;
    } | null;
    runs?: Array<{ at: string; cached: boolean }>;
  } | null;
  production: {
    producer?: { provider: string; models: string[]; cached?: boolean; at?: string } | null;
    clip?: { targetSec: number; startSec: number; endSec: number; reason: string } | null;
    cleanup?: string | null;
    intent?: string | null;
    sourceDuration?: number | null;
  } | null;
}

export interface InspectorProps {
  selection: Selection | null;
  /** The currently-selected scene's resolved cue, or null when nothing is selected. */
  cue: SceneCue | null;
  /** The output frame (`settings.width/height`) — slot geometry follows it (R15). */
  frame: { width: number; height: number };
  /** Every live cue id, in time order — the §56b "apply to all" fan-out list. */
  allSceneIds: string[];
  edits: ReturnType<typeof useEdits>;
  /**
   * Drops the ELEMENT half of the selection (PLAN Task 2): the "Delete
   * element" button calls this right after hiding, with `elementId: null`
   * — the element has zero rect once `editStyle` returns `display:none`
   * (`hitTest.rectOf`, Overlay's box-measure effect, would collapse to
   * nothing), so nothing on stage is left for an ELEMENT selection to keep
   * pointing at. The SCENE half survives on purpose: it lands the user on
   * this same scene's panel, right where the "Hidden elements" Restore
   * list they just populated lives.
   */
  onSelect: (selection: Selection | null) => void;
  /**
   * The theme actually on screen right now (defaults merged with the
   * override doc) — the fallback a theme field shows when the user hasn't
   * overridden that token. Hardcoding a fallback here instead (as before)
   * would show the wrong swatch for anyone whose production resolved to a
   * theme other than `defaultTheme`.
   */
  resolvedTheme: Theme;
  /** The caption words under the cue's window — what "tracking" tracks. */
  anchorText?: string;
  /** Live framing preview (PLAN Task B) — the zoom slider writes it while
   * scrubbing, the release commits the real patch and clears it. */
  onVideoPreview: (preview: VideoPreview | null) => void;
  /** Run provenance and cost for the no-selection view (R21 §104). */
  runInfo?: RunInfo | null;
  /**
   * The last produce was typed with `--no-captions` (render-props'
   * `captionsHiddenByFlag`). Surfaced so the Captions toggle can say the
   * honest thing: that pin replays on every Render, so the toggle — which
   * only writes the OVERRIDE side of the OR — cannot bring captions back
   * on such a workdir.
   */
  captionsHiddenByFlag?: boolean;
  /**
   * "Delete this chunk"'s WRITE boundary (cut review step 4 follow-up): the
   * cue's window speaks the player's LIVE clock (App retimes every cue under
   * a live cleanup veto), but a fresh `cuts[]` entry's `startSec`/`endSec`
   * speak the LAST RENDER's output seconds — produce resolves `src` against
   * the prior TimeMap (the `OverrideDocSchema.cuts` comment), so an unmapped
   * write lands the cut the revived seconds off. Both endpoints convert
   * through `cutRangeToOldClock` at the click. Identity default, so the
   * no-veto path (and every existing harness) writes bit-identical values.
   */
  fromLive?: (sec: number) => number;
  /** `fromLive`'s guard (`previewClockMappers.hasOldClockPreimage`) — feeds
   * `cutRangeToOldClock`'s exact/shrunk/degenerate verdict. Defaults to
   * always-true, the no-veto shape. */
  hasOldClockPreimage?: (sec: number) => boolean;
  /**
   * Live-output → SOURCE seconds (`previewClockMappers.toSourceSec`), the
   * cut's own anchor since the cut-review rework: the cue's window resolves
   * through it at the click and the entry is written `{startSec, endSec,
   * src}` — the ⌘B dual-write posture (Overlay.tsx), now allowed for cuts
   * too (`OverrideDocSchema.cuts`). That is what makes "Delete this chunk"
   * work INSIDE revived material, where no old-clock window exists: the
   * record clamps, the source anchor is exact, and the preview applies it
   * live. NULL (no spans, no live map) is the honest fallback and keeps the
   * pre-rework flow verbatim, refusal included — a source second is never
   * guessed. Defaults to null so every existing harness pins that path.
   */
  toSourceSec?: ((sec: number) => number) | null;
  /** Visible refusal channel for a cut window with NO old-clock extent at
   * all (`cutRangeToOldClock`'s degenerate verdict) and NO `toSourceSec` to
   * anchor it with instead — App's dismissible notice, the same non-fatal
   * chrome as its other gesture refusals. */
  onClockRefused?: (message: string) => void;
  /**
   * The SFX marker the timeline lane has selected, already merged (plan +
   * overrides) by `sfxLaneMarkers`. Non-null takes the WHOLE panel, above the
   * element/scene branches — App keeps the two selection namespaces mutually
   * exclusive, so this can never be showing over a scene the user also thinks
   * is selected.
   */
  sfxMarker?: SfxMarker | null;
  /**
   * The overlay chip the lane has selected (`overlayLaneMarkers`). Same
   * whole-panel, mutually-exclusive contract as `sfxMarker` — App keeps the
   * three selection namespaces exclusive.
   */
  overlayMarker?: OverlayMarker | null;
  /**
   * The selected overlay has no room beside the captions, so the render drops
   * it and its pop (final review I3). The panel says so and offers to place it
   * by hand, since a hand-placed box dodges nothing.
   */
  overlayNoRoom?: boolean;
  /** Opens the tray (Task 8) — here, in swap mode for the selected chip. */
  onOpenOverlayTray?: (req: OverlayTrayRequest) => void;
  /**
   * "Add an image" → "Add at playhead": App snaps the playhead to a kept
   * word (the overlay lane's anchors) and opens the tray in add mode —
   * the library grid Swap uses. Returns false when no word is there.
   * Absent (no transcript) hides the section.
   */
  onAddOverlayAtPlayhead?: () => boolean;
  /**
   * `/api/sfx/library` — every sound INSTALLED, level-agnostic on purpose:
   * the model's `--sfx-level` gate prices the model's own plan, and an
   * explicit user choice outranks it (Phase 3 doctrine), so the dropdown
   * offers a meme sound on a `subtle` video without comment.
   */
  sfxLibrary?: readonly SfxLibrarySound[];
  /**
   * This production HAS a `sfx` plan — the same signal that draws the lane.
   * Gates the "add a sound" palette, because produce only applies the override
   * layer when a plan exists (`if (sfxPlan)`, produce.ts): offering an add on
   * a workdir produced without `--sfx` would promise an effect no render would
   * ever play.
   */
  sfxEnabled?: boolean;
  /**
   * `/api/luts` — the Color section's .cube menu plus the config-level
   * default grade. Doc-global like the theme tokens, so it rides the
   * no-selection panel. Absent (fetch failed / old server) degrades to the
   * empty menu: presets and Off still work, only the LUT entries and the
   * "Default" label go missing.
   */
  lutMenu?: LutMenu;
  /**
   * Deleted scenes at their LIVE windows (App's ghostCues) — the plain take
   * covering one offers its Restore chip. A hidden scene has no block and no
   * selection of its own any more (field report 2026-08-31): the take the
   * fill minted is the cue the player reads, so it owns the controls AND the
   * way back.
   */
  deletedScenes?: readonly SceneCue[];
  /**
   * The transcript word under the playhead, read AT THE CLICK — the
   * CoverPanel's `playheadSec` idiom: the panel must not re-render on every
   * frame just to keep a number it needs once. Null when no word is there to
   * anchor to (a gap, or a clip with no words left), and the palette says so
   * rather than guessing an index.
   */
  sfxWordAtPlayhead?: () => number | null;
  /**
   * The player's current second, read AT RENDER (same pull-idiom as
   * `sfxWordAtPlayhead` — the panel must not re-render per frame). Fresh
   * whenever the panel re-renders, which includes every slider tick — so the
   * "playhead is outside this block" hint below is current exactly when the
   * user is editing, which is when it matters (field report 2026-08-31: a
   * caption moved on a block the playhead was not in, and the edit looked
   * like it did nothing until playback entered the window).
   */
  playheadSec?: () => number;
  redactions?: readonly Redaction[];
  resolvedRedactions?: readonly ResolvedRedaction[];
  selectedRedaction?: Redaction | null;
  redactionSelection?: string | null;
  onSelectRedaction?: (id: string | null) => void;
  autoRedactionIds?: ReadonlySet<string>;
  manualRedactionIds?: ReadonlySet<string>;
  hiddenAutoRedactions?: readonly Redaction[];
  onAddBlur?: () => void;
  onSeekSec?: (sec: number) => void;
}

const row: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
/** Two fields on one line — the X/Y and W/H pairs (R20 §96). */
const pairGrid: React.CSSProperties = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 };
const label: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "#9A9AA3",
};
const numberInput: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 13,
  background: "var(--bg-input)",
  border: "1px solid var(--border-default)",
  borderRadius: 6,
  color: "#fff",
  padding: "6px 8px",
  width: "100%",
};
const textInput: React.CSSProperties = {
  ...numberInput,
  fontFamily: "var(--font-sans)",
};
/**
 * The value half of a label-left / value-right row (SliderField): no chrome
 * of its own, right-aligned in the SELECT blue so it reads as a readout —
 * but still a real input, so typing and drag-to-scrub (R20 §96) work there
 * exactly as they do in a boxed field. Blue, not brand yellow: the accent
 * token comment in index.css assigns yellow to primary actions and blue to
 * UI selection/controls, and a value beside a slider is the control half.
 */
const bareValue: React.CSSProperties = {
  ...numberInput,
  background: "transparent",
  border: "none",
  color: "var(--accent-select)",
  textAlign: "right",
  padding: "0 0",
  width: 64,
  minWidth: 0,
  fontSize: 12,
  fontWeight: 600,
};
const section: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 14,
  padding: "16px 18px",
  borderBottom: "1px solid #22222a",
};
/** Neutral control base. Destructive actions opt in via `dangerButton` —
 * the old base WAS danger-styled, so every neutral button spread it and
 * then recoloured, and a future edit that forgot the override shipped red. */
const button: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "var(--text-primary)",
  background: "transparent",
  border: "1px solid var(--border-default)",
  borderRadius: 6,
  padding: "7px 10px",
  cursor: "pointer",
};
const dangerButton: React.CSSProperties = {
  ...button,
  color: "var(--accent-danger)",
  border: "1px solid #452626",
};

/**
 * Blur before running a destructive/mutating button's click (PLAN
 * 2026-08-04 Task 2, bug 4). Confirmed via a jsdom mount, not assumed: a
 * click that switches which Inspector view renders (Delete/Restore scene)
 * unmounts the button and the browser already resets focus to `<body>` —
 * but a click that DOESN'T change the view (Reset element/framing/box/
 * bubble/captions, Un-pin, Apply to all) leaves React re-using the exact
 * same DOM node, and the button keeps focus after its own click. Overlay's
 * global keydown listener has no `Enter` case, so a focused button just
 * sits there ready to silently re-fire its own click on the next Enter
 * press instead of any shortcut reaching the player or timeline — a
 * narrower guard (treating a focused button as "typing", the way inputs
 * already are) was rejected because it would also block Enter/Space from
 * activating a legitimately-focused button elsewhere (the stage's own
 * Play/Pause, `?`'s ShortcutsModal) — the failure mode a chunk of
 * `Overlay.tsx`'s own guard exists to avoid. Blurring here instead is
 * unconditional across every button below, Delete/Restore included: the
 * rule then doesn't depend on an unmount happening to keep resetting focus
 * on its own.
 */
const blurActive = (): void => {
  (document.activeElement as HTMLElement | null)?.blur?.();
};

/** Display precision (§48): three decimals is enough for any real edit —
 * never the 13 digits of float dust a drag can produce. */
const roundShown = (v: number): string => String(Math.round(v * 1000) / 1000);

/** Millisecond precision for a value about to be STORED (`cuts[].src`) — the
 * ⌘B rule (Overlay.tsx): rounds belong to the values being written, not to
 * the clock the gesture happened to be on. Also what makes the reducer's
 * src-equality dedupe an exact comparison rather than a tolerance. */
const round3 = (v: number): number => Math.round(v * 1000) / 1000;

/**
 * Play one sound through the edit server's own preview route.
 *
 * The URL is built by `sfxAudioUrl` (the pure half, tested), and only the
 * PLAY is here — the `openCommand`/`openInBrowser` split. Failures are
 * swallowed on purpose: a browser that refuses to start audio without a
 * gesture, or a pack file deleted since the library loaded (a 404), must cost
 * the click, never the panel. This stays the AUDITION affordance — "what does
 * this sound like" with the player parked — alongside the timeline's synced
 * preview (`useSfxPreview`, 2026-08-29), which answers the different question
 * of how it lands in the cut.
 */
const previewSound = (soundId: string): void => {
  try {
    void new Audio(sfxAudioUrl(soundId)).play()?.catch(() => {});
  } catch {
    // no audio element, or the environment refuses one — nothing to report
  }
};

/**
 * The library dropdown's options, with the CURRENT sound guaranteed present.
 *
 * A placement can name a sound the library no longer has (a user pack removed
 * between produce and this session — `resolveSfxCues`' "unknown sound" drop).
 * Without its own option the select would render blank and the first change
 * event would silently rewrite the placement to whatever sorted first, so the
 * missing id is offered explicitly and says what it is.
 */
const soundOptions = (
  library: readonly SfxLibrarySound[],
  current: string | null,
): React.ReactNode[] => {
  const options = library.map((s) => (
    <option key={s.id} value={s.id}>
      {s.id}: {s.whenToUse}
    </option>
  ));
  if (current !== null && !library.some((s) => s.id === current)) {
    options.unshift(
      <option key={current} value={current}>
        {current} (not in the library)
      </option>,
    );
  }
  return options;
};

/**
 * "Add a sound" — the palette every USER-added placement comes from.
 *
 * Anchored to the word under the playhead, never to the playhead's second:
 * the doc stores a word index (recut-immune by construction,
 * `OverrideDocSchema.sfx`), and the output instant is re-derived on every run.
 * No word under the playhead ⇒ the button refuses out loud rather than
 * guessing an index — the `onClockRefused` posture, said in place.
 */
const SfxAddSection: React.FC<{
  edits: ReturnType<typeof useEdits>;
  library: readonly SfxLibrarySound[];
  wordAtPlayhead: () => number | null;
}> = ({ edits, library, wordAtPlayhead }) => {
  const [soundId, setSoundId] = React.useState<string>("");
  const [refused, setRefused] = React.useState(false);
  const chosen = soundId || library[0]?.id || "";
  return (
    <div style={section} data-testid="sfx-add-section">
      <span style={label}>Add a sound</span>
      {library.length === 0 ? (
        <div style={{ fontSize: 12, color: "#9A9AA3" }}>
          No sounds installed. Drop a pack in ~/.ossclip/sfx.
        </div>
      ) : (
        <>
          <select
            aria-label="Sound effect"
            data-testid="sfx-add-sound"
            style={numberInput}
            value={chosen}
            onChange={(e) => setSoundId(e.target.value)}
          >
            {soundOptions(library, null)}
          </select>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              data-testid="sfx-add"
              style={{ ...button, color: "#EDEDF2", borderColor: "#2A2A33" }}
              onClick={() => {
                blurActive();
                const word = wordAtPlayhead();
                if (word === null) {
                  setRefused(true);
                  return;
                }
                setRefused(false);
                edits.addSfx(chosen, word);
              }}
            >
              Add at playhead
            </button>
            <button
              data-testid="sfx-add-preview"
              style={{ ...button, color: "#EDEDF2", borderColor: "#2A2A33" }}
              onClick={() => {
                blurActive();
                previewSound(chosen);
              }}
            >
              ▸ Hear it
            </button>
          </div>
          {refused ? (
            <div data-testid="sfx-add-refused" style={{ fontSize: 12, color: "#FFE14D" }}>
              No transcript word under the playhead. A sound effect is anchored to a word, so
              park the playhead over speech and try again.
            </div>
          ) : null}
        </>
      )}
    </div>
  );
};

/**
 * "Add an image" (overlay-transform): the sound palette's twin, minus the
 * dropdown — the pick happens in the tray's library grid (the one Swap
 * opens), where you can SEE the pictures, add a new one by URL or file,
 * and place it in one go. Not gated on an sfx plan: an overlay needs only
 * a transcript word to anchor to.
 */
const OverlayAddSection: React.FC<{ onAddAtPlayhead: () => boolean }> = ({ onAddAtPlayhead }) => {
  const [refused, setRefused] = React.useState(false);
  return (
    <div style={section} data-testid="overlay-add-section">
      <span style={label}>Add an image</span>
      <div style={{ display: "flex", gap: 8 }}>
        <button
          data-testid="overlay-add"
          style={{ ...button, color: "#EDEDF2", borderColor: "#2A2A33" }}
          onClick={() => {
            blurActive();
            setRefused(!onAddAtPlayhead());
          }}
        >
          Add at playhead
        </button>
      </div>
      {refused ? (
        <div data-testid="overlay-add-refused" style={{ fontSize: 12, color: "#FFE14D" }}>
          No transcript word under the playhead — an image is anchored to a word, so park the
          playhead over speech and try again.
        </div>
      ) : null}
    </div>
  );
};

/**
 * One Color slider — the sfx gain slider's shape (readout in the label, one
 * scrub = one undo step via the caller's coalesce key). No double-click
 * reset: no slider in this editor has one, and inventing the gesture for one
 * section would make it the only place it works.
 */
const GradeSlider: React.FC<{
  id: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (v: number) => void;
}> = ({ id, value, min, max, step, onCommit }) => (
  <div style={row}>
    <span style={label}>
      {id}{"  "}
      <span style={{ color: "#EDEDF2" }}>{value.toFixed(2)}</span>
    </span>
    <input
      type="range"
      aria-label={id}
      data-testid={`grade-${id}`}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onCommit(Number(e.target.value))}
    />
  </div>
);

const NumberField: React.FC<{
  id: string;
  value: number;
  onCommit: (v: number) => void;
  min?: number;
  max?: number;
  /**
   * Value change per pixel of horizontal drag on the LABEL (R20 §96, the
   * Filmora gesture): press the label and slide left/right to scrub the
   * value; a plain click focuses the input for typing as before. Defaults
   * to range/240 when bounded, else 0.5/px.
   */
  dragStep?: number;
  /**
   * Render the INPUT ONLY, with no stacked label: the right-hand half of a
   * label-left / value-right row whose label belongs to the caller
   * (SliderField). Same draft / scrub / clamp logic either way, so §48's
   * rules stay implemented exactly once.
   */
  bare?: boolean;
}> = ({ id, value, onCommit, min, max, dragStep, bare }) => {
  // A DRAFT while focused (§48): the field is controlled from the committed
  // value, and re-formatting the text mid-keystroke would wipe what the user
  // is typing — "0,8" would snap to "0" the instant the comma landed.
  const [draft, setDraft] = React.useState<string | null>(null);
  const [scrubbing, setScrubbing] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const drag = React.useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const lo = min ?? -Infinity;
  const hi = max ?? Infinity;
  const perPx =
    dragStep ?? (min !== undefined && max !== undefined ? (max - min) / 240 : 0.5);
  // Not focused → the INPUT is the scrub surface (R21 §99, the Filmora
  // gesture exactly): press and slide inside the field to adjust; a clean
  // click (≤2px of travel) focuses it for typing. Once focused it is a plain
  // text field again — dragging selects text, keys edit — until blur.
  const editing = draft !== null;
  const input = (
    <input
      // type="text" + inputMode="decimal", NOT type="number" (§48): in a
      // comma-decimal locale the number input renders "0,8" but reports a
      // typed comma value as an EMPTY string, so the field could display a
      // number that can never be committed. §43 fixed `step`; the locale
      // separator was the second half of the same unusable-field defect.
      type="text"
      inputMode="decimal"
      ref={inputRef}
      aria-label={id}
      data-testid={`field-${id}`}
      style={{
        ...(bare ? bareValue : numberInput),
        ...(editing ? {} : { cursor: "ew-resize", touchAction: "none" }),
        ...(scrubbing ? { color: "#FFE14D", ...(bare ? {} : { borderColor: "#FFE14D" }) } : {}),
      }}
      value={draft ?? (Number.isFinite(value) ? roundShown(value) : "0")}
      onFocus={(e) => setDraft(e.target.value)}
      onBlur={() => setDraft(null)}
      onPointerDown={(e) => {
        if (editing) return; // focused = a text field; leave selection alone
        // preventDefault keeps the browser from focusing on mousedown — the
        // gesture decides: a drag scrubs, a clean click focuses on release.
        e.preventDefault();
        drag.current = { x: e.clientX, v: Number.isFinite(value) ? value : 0, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
        setScrubbing(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!d.moved && Math.abs(dx) <= 2) return; // a click, until it isn't
        d.moved = true;
        // Commits per move under the caller's fixed coalesce key, so one
        // scrub is one undo step — the contract the sliders already hold.
        // Quantized to the §48 display precision, so a scrub can never
        // commit float dust the field itself would refuse to show.
        const next = Math.round(Math.min(hi, Math.max(lo, d.v + dx * perPx)) * 1000) / 1000;
        onCommit(next);
      }}
      onPointerUp={() => {
        const wasDrag = drag.current?.moved === true;
        drag.current = null;
        setScrubbing(false);
        // A click without a drag focuses for typing — exactly where the
        // field was before scrubbing existed.
        if (!wasDrag) {
          inputRef.current?.focus();
          inputRef.current?.select();
        }
      }}
      onPointerCancel={() => {
        drag.current = null;
        setScrubbing(false);
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        // Accept both decimal separators; skip while the text is not yet a
        // number ("", "-", "0,") so a still-typing input never commits
        // garbage. Clamp to the declared range so the schema's own bounds
        // reject nothing the UI accepted.
        const text = e.target.value.trim();
        if (text === "") return;
        const parsed = Number(text.replace(",", "."));
        if (!Number.isFinite(parsed)) return;
        onCommit(Math.min(hi, Math.max(lo, parsed)));
      }}
    />
  );
  // `bare` → the caller owns the label, so only the input is returned.
  if (bare) return input;
  return (
    <div style={row}>
      <span style={label}>{id}</span>
      {input}
    </div>
  );
};

/**
 * One slider row: label left, editable readout right, range underneath.
 *
 * The readout IS `NumberField`'s input in its `bare` form, so typing and the
 * drag-to-scrub gesture (R20 §96) stay exactly where they are on every other
 * field — the slider is the affordance the reference design adds, not a
 * replacement for precision. One commit per gesture still rides the
 * caller's coalesce key.
 */
const SliderField: React.FC<{
  id: string;
  label?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Suffix painted beside the readout ("px", "%"). */
  unit?: string;
  dragStep?: number;
  onCommit: (v: number) => void;
}> = ({ id, label: labelText, value, min, max, step, unit, dragStep, onCommit }) => (
  <div style={row}>
    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
      <span style={label}>{labelText ?? id}</span>
      <span style={{ display: "inline-flex", alignItems: "baseline", gap: 0 }}>
        <NumberField bare id={id} value={value} min={min} max={max} dragStep={dragStep} onCommit={onCommit} />
        {unit ? (
          <span style={{ fontSize: 12, fontWeight: 600, color: "var(--accent-select)" }}>{unit}</span>
        ) : null}
      </span>
    </div>
    <input
      type="range"
      className="ossclip-range"
      data-testid={`slider-${id}`}
      aria-label={labelText ?? id}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onCommit(Number(e.target.value))}
    />
  </div>
);

/**
 * The four category glyphs, drawn here rather than imported: each is the
 * literal concept it labels (a photo, an inset frame, a box beside its
 * shadow corner, a double-bordered box), which is also what the reference
 * design shows. Relevance first, so this does not read as an icon-set pick
 * (R-04).
 */
const FrameGlyph: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <svg
    width={15}
    height={15}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.4}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);
const GlyphBackground: React.FC = () => (
  <FrameGlyph>
    <rect x={2.25} y={3} width={11.5} height={10} rx={1.5} />
    <circle cx={5.75} cy={6.5} r={1.1} />
    <path d="M3 12l3-3 2.25 2.25L10.75 8l2.75 2.75" />
  </FrameGlyph>
);
const GlyphPadding: React.FC = () => (
  <FrameGlyph>
    <rect x={2.25} y={3} width={11.5} height={10} rx={1.5} strokeDasharray="2.4 2" />
    <rect x={5.5} y={6} width={5} height={4} rx={0.8} />
  </FrameGlyph>
);
const GlyphShadow: React.FC = () => (
  <FrameGlyph>
    <rect x={2.5} y={2.5} width={7} height={7} rx={1.5} />
    <path d="M13.5 7v4a2 2 0 0 1-2 2H7" />
  </FrameGlyph>
);
const GlyphBorder: React.FC = () => (
  <FrameGlyph>
    <rect x={2.25} y={3.25} width={11.5} height={9.5} rx={2.5} strokeWidth={1.8} />
    <rect x={5} y={6} width={6} height={4} rx={1.2} />
  </FrameGlyph>
);

/**
 * One collapsible category of the Background & frame section.
 *
 * The header (glyph + title + hint + chevron) is the toggle. The per-group
 * RESET is its own button OUTSIDE the toggle: sharing one button would make
 * "reset" collapse the card the user is still reading, and nested buttons
 * are not valid HTML. Open state belongs to the caller so Background can
 * ship open while the other three start closed.
 */
const FrameCard: React.FC<{
  testId: string;
  title: string;
  hint: string;
  glyph: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  onReset?: () => void;
  children?: React.ReactNode;
}> = ({ testId, title, hint, glyph, open, onToggle, onReset, children }) => (
  <div
    data-testid={testId}
    style={{
      background: "var(--bg-elevated)",
      border: "1px solid var(--border-default)",
      borderRadius: 8,
      padding: "12px 14px",
      display: "flex",
      flexDirection: "column",
      gap: 12,
    }}
  >
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <button
        type="button"
        className="ossclip-frame-card-toggle"
        data-testid={`${testId}-toggle`}
        aria-expanded={open}
        onClick={() => {
          blurActive();
          onToggle();
        }}
        style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 10, textAlign: "left" }}
      >
        <span
          style={{
            width: 26,
            height: 26,
            borderRadius: 6,
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            // Select blue, not brand yellow: the chip marks a CONTROL group,
            // and index.css assigns yellow to actions, blue to UI selection.
            background: "rgba(91, 140, 255, 0.16)",
            color: "var(--accent-select)",
          }}
        >
          {glyph}
        </span>
        <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>{title}</span>
          <span style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.35 }}>{hint}</span>
        </span>
        <span
          aria-hidden="true"
          style={{ marginLeft: "auto", fontSize: 12, color: "var(--text-muted)", flexShrink: 0 }}
        >
          {open ? "▾" : "▸"}
        </span>
      </button>
      {onReset ? (
        <button
          type="button"
          className="ossclip-btn ossclip-btn-ghost"
          data-testid={`${testId}-reset`}
          title={`Reset ${title.toLowerCase()}`}
          aria-label={`Reset ${title}`}
          onClick={() => {
            blurActive();
            onReset();
          }}
          style={{
            flexShrink: 0,
            width: 26,
            height: 26,
            padding: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 13,
          }}
        >
          ↺
        </button>
      ) : null}
    </div>
    {open ? <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>{children}</div> : null}
  </div>
);

type BackgroundKind = "wallpaper" | "color" | "gradient" | "image";

const COLOR_PRESETS = [
  "#7C3AED",
  "#3B82F6",
  "#10B981",
  "#EF4444",
  "#F97316",
  "#EC4899",
  "#8B5CF6",
  "#14B8A6",
  "#EAB308",
  "#6366F1",
  "#6B7280",
  "#000000",
  "#FFFFFF",
  "#F43F5E",
  "#22C55E",
  "#0EA5E9",
  "#D946EF",
] as const;

const directionThumbnailCss = (dir: GradientDirection): string => {
  if (dir === "circle-out") {
    return "radial-gradient(circle closest-side at center, #6b7280, #f3f4f6)";
  }
  if (dir === "circle-in") {
    return "radial-gradient(circle closest-side at center, #f3f4f6, #6b7280)";
  }
  return `linear-gradient(${dir}, #6b7280, #f3f4f6)`;
};

const gradientPreviewCss = (start: string, end: string, dir: GradientDirection): string => {
  if (dir === "circle-out") {
    return `radial-gradient(circle closest-side at center, ${start}, ${end})`;
  }
  if (dir === "circle-in") {
    return `radial-gradient(circle closest-side at center, ${end}, ${start})`;
  }
  return `linear-gradient(${dir.replace(/^to /, "")}, ${start}, ${end})`;
};

/**
 * "Background & frame" — doc-global, so it lives on this same no-selection
 * panel next to the Color grade. The ABSENT key is the feature being off (a
 * pre-feature overrides.json must render byte-identically), and every
 * control is seeded from `defaultFrameStyle()`, so the first interaction
 * writes the whole ScreenArc default set at once rather than a
 * half-document.
 *
 * Four categories: Background first and OPEN by default — it holds the tabs
 * that turn the feature on, so it must never sit behind a closed header —
 * then Padding / Shadow / Border, each collapsible, each with its own
 * reset, each rendered ONLY while the feature is on. There is no "Off" tab:
 * picking a type enables, the footer's Remove disables.
 */
interface BackgroundTabProps {
  bg: Background;
  currentTab: BackgroundKind;
  dragging: boolean;
  setDragging: React.Dispatch<React.SetStateAction<boolean>>;
  swatch: (css: string) => string;
  write: (patch: Partial<FrameStyle>, coalesce?: string) => void;
  uploadBackground: (file: File) => void;
}

const BackgroundColorGradientTab: React.FC<Pick<BackgroundTabProps, "bg" | "currentTab" | "swatch" | "write">> = ({
  bg,
  currentTab,
  swatch,
  write,
}) => (
  <>
            {currentTab === "color" && bg.type === "color" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(6, 1fr)",
                    gap: 6,
                  }}
                >
                  {COLOR_PRESETS.map((hex) => {
                    const isSelected = bg.color.toLowerCase() === hex.toLowerCase();
                    const isWhite = hex === "#FFFFFF";
                    return (
                      <button
                        key={hex}
                        type="button"
                        data-testid={`frame-color-preset-${hex.replace("#", "")}`}
                        aria-label={`Color ${hex}`}
                        aria-pressed={isSelected}
                        onClick={() => write({ background: { type: "color", color: hex } }, "frame:bg-color")}
                        style={{
                          width: "100%",
                          aspectRatio: "1",
                          padding: 0,
                          borderRadius: 8,
                          background: hex,
                          border: isSelected
                            ? "2px solid var(--accent-select)"
                            : isWhite
                              ? "1px solid var(--border-strong)"
                              : "1px solid rgba(255, 255, 255, 0.1)",
                          boxShadow: isSelected
                            ? "0 0 0 2px var(--bg-panel), 0 0 0 4px var(--accent-select)"
                            : "0 1px 2px rgba(0, 0, 0, 0.2)",
                          cursor: "pointer",
                          transition: "transform 0.1s ease, box-shadow 0.15s ease",
                        }}
                      />
                    );
                  })}
                  {/* Custom color picker swatch with conic rainbow gradient and '+' */}
                  <label
                    title="Custom color"
                    style={{
                      position: "relative",
                      width: "100%",
                      aspectRatio: "1",
                      borderRadius: 8,
                      background: "conic-gradient(from 0deg, #f43f5e, #eab308, #22c55e, #0ea5e9, #8b5cf6, #f43f5e)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                      overflow: "hidden",
                      border: "1px solid rgba(255, 255, 255, 0.2)",
                      boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)",
                    }}
                  >
                    <span
                      style={{
                        color: "#ffffff",
                        fontSize: 18,
                        fontWeight: 600,
                        lineHeight: 1,
                        textShadow: "0 1px 2px rgba(0, 0, 0, 0.6)",
                        pointerEvents: "none",
                      }}
                    >
                      +
                    </span>
                    <input
                      type="color"
                      data-testid="frame-bg-color-swatch"
                      value={swatch(bg.color)}
                      onChange={(e) => write({ background: { type: "color", color: e.target.value } }, "frame:bg-color")}
                      style={{
                        position: "absolute",
                        inset: -8,
                        width: "200%",
                        height: "200%",
                        opacity: 0,
                        cursor: "pointer",
                      }}
                    />
                  </label>
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <span style={label}>Hex</span>
                  <input
                    aria-label="Background hex color"
                    data-testid="frame-bg-color-text"
                    style={{ ...textInput, flex: 1 }}
                    value={bg.color}
                    onChange={(e) => write({ background: { type: "color", color: e.target.value } }, "frame:bg-color")}
                  />
                </div>
              </div>
            ) : null}

            {/* GRADIENT TAB */}
            {currentTab === "gradient" && bg.type === "gradient" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", gap: 10, alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap" }}>
                  {/* Left: COLORS */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 auto", minWidth: 64 }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.06em", textTransform: "uppercase" }}>
                      Colors
                    </span>
                    <GradientStopSwatch
                      labelText="Start"
                      ariaLabel="Gradient start color"
                      testId="frame-grad-start"
                      value={swatch(bg.start)}
                      onChange={(v) => write({ background: { ...bg, start: v } }, "frame:grad-start")}
                    />
                    <GradientStopSwatch
                      labelText="End"
                      ariaLabel="Gradient end color"
                      testId="frame-grad-end"
                      value={swatch(bg.end)}
                      onChange={(v) => write({ background: { ...bg, end: v } }, "frame:grad-end")}
                    />
                  </div>

                  {/* Right: DIRECTION */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 auto", minWidth: 140 }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.06em", textTransform: "uppercase" }}>
                      Direction
                    </span>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
                      {GRADIENT_DIRECTIONS.map((dir) => {
                        const isSelected = bg.direction === dir;
                        return (
                          <button
                            key={dir}
                            type="button"
                            data-testid={`frame-grad-dir-${dir.replace(/\s+/g, "-")}`}
                            title={dir}
                            aria-label={dir}
                            aria-pressed={isSelected}
                            onClick={() => write({ background: { ...bg, direction: dir } }, "frame:grad-direction")}
                            style={{
                              width: "100%",
                              maxWidth: 28,
                              aspectRatio: "1",
                              padding: 0,
                              borderRadius: 6,
                              border: isSelected ? "2px solid var(--accent-select)" : "1px solid var(--border-default)",
                              background: directionThumbnailCss(dir),
                              cursor: "pointer",
                              boxShadow: isSelected ? "0 0 0 1px var(--accent-select)" : "none",
                              transition: "background 0.15s ease, color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease",
                            }}
                          />
                        );
                      })}
                    </div>
                    {/* Kept hidden select for programmatic test access */}
                    <select
                      data-testid="frame-grad-direction"
                      style={{ display: "none" }}
                      value={bg.direction}
                      onChange={(e) =>
                        write({ background: { ...bg, direction: e.target.value as GradientDirection } }, "frame:grad-direction")
                      }
                    >
                      {GRADIENT_DIRECTIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Gradient preview bar */}
                <div
                  data-testid="frame-gradient-preview"
                  style={{
                    borderRadius: 8,
                    border: "1px solid var(--border-default)",
                    height: 38,
                    background: gradientPreviewCss(bg.start, bg.end, bg.direction),
                  }}
                />

                {/* Apply Colors button */}
                <button
                  type="button"
                  data-testid="frame-grad-apply"
                  onClick={() => write({ background: { ...bg, start: bg.start, end: bg.end, direction: bg.direction } }, "frame:grad-apply")}
                  style={{
                    width: "100%",
                    background: "var(--accent-select)",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: 8,
                    padding: "9px 16px",
                    fontSize: 13,
                    fontWeight: 600,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    cursor: "pointer",
                    boxShadow: "0 2px 4px rgba(0, 0, 0, 0.25)",
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m14 12-8.5 8.5a2.12 2.12 0 1 1-3-3L11 9" />
                    <path d="M15 13 9 7l4-4 6 6-4 4Z" />
                    <path d="m18 10 2-2" />
                  </svg>
                  Apply Colors
                </button>
              </div>
            ) : null}

            {/* WALLPAPER TAB */}
  </>
);

const BackgroundMediaTab: React.FC<Pick<BackgroundTabProps, "bg" | "currentTab" | "dragging" | "setDragging" | "write" | "uploadBackground">> = ({
  bg,
  currentTab,
  dragging,
  setDragging,
  write,
  uploadBackground,
}) => (
  <>
            {currentTab === "wallpaper" && bg.type === "wallpaper" ? (
              <div data-testid="frame-wallpaper-grid" style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                {Array.from({ length: WALLPAPER_COUNT }, (_, i) => i + 1).map((n) => {
                  const selected = bg.file === wallpaperFile(n);
                  return (
                    <button
                      key={n}
                      type="button"
                      data-testid={`frame-wallpaper-${n}`}
                      aria-pressed={selected}
                      onClick={() => write({ background: { type: "wallpaper", file: wallpaperFile(n) } })}
                      style={{
                        padding: 0,
                        background: "none",
                        border: selected ? "2px solid #FFE14D" : "1px solid #2A2A33",
                        borderRadius: 6,
                        overflow: "hidden",
                        cursor: "pointer",
                      }}
                    >
                      <img
                        src={`/${wallpaperThumb(n)}`}
                        alt={`Wallpaper ${n}`}
                        style={{ display: "block", width: "100%", aspectRatio: "16 / 9", objectFit: "cover" }}
                      />
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* IMAGE TAB */}
            {currentTab === "image" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {bg.type === "image" && bg.file ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <img
                      src={`/media/${bg.file}`}
                      alt="Current background preview"
                      style={{
                        width: "100%",
                        height: 120,
                        objectFit: "cover",
                        borderRadius: 8,
                        border: "1px solid var(--border-default)",
                      }}
                    />
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 0 }}>
                      <span
                        data-testid="frame-image-note"
                        style={{
                          fontSize: 12,
                          color: "var(--text-muted)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          flex: 1,
                          minWidth: 0,
                        }}
                      >
                        {bg.file}
                      </span>
                      <button
                        type="button"
                        className="ossclip-btn"
                        onClick={() => document.getElementById("frame-image-input")?.click()}
                        style={{ padding: "4px 10px", fontSize: 12, flexShrink: 0 }}
                      >
                        Replace Image
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* Upload dropzone from image.png */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Upload background image"
                  data-testid="frame-image-dropzone"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      (e.currentTarget.querySelector('input[type="file"]') as HTMLInputElement | null)?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) uploadBackground(file);
                  }}
                  onClick={() => document.getElementById("frame-image-input")?.click()}
                  style={{
                    border: dragging ? "2px dashed var(--accent-select)" : "2px dashed rgba(91, 140, 255, 0.4)",
                    borderRadius: 12,
                    padding: "24px 16px",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    cursor: "pointer",
                    background: dragging ? "rgba(91, 140, 255, 0.12)" : "rgba(91, 140, 255, 0.04)",
                    transition: "background 0.15s ease, color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease",
                  }}
                >
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: "50%",
                      background: "rgba(91, 140, 255, 0.15)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <svg
                      width="24"
                      height="24"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="var(--accent-select)"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
                      <path d="M12 12v9" />
                      <path d="m16 16-4-4-4 4" />
                    </svg>
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
                    Upload Image
                  </span>
                  <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                    PNG, JPG, GIF up to 10MB
                  </span>
                </div>
              </div>
            ) : null}
  </>
);

const BackgroundTabPanels: React.FC<BackgroundTabProps> = (props) => (
  <>
    <BackgroundColorGradientTab
      bg={props.bg}
      currentTab={props.currentTab}
      swatch={props.swatch}
      write={props.write}
    />
    <BackgroundMediaTab
      bg={props.bg}
      currentTab={props.currentTab}
      dragging={props.dragging}
      setDragging={props.setDragging}
      write={props.write}
      uploadBackground={props.uploadBackground}
    />
  </>
);

const FrameStyleCards: React.FC<{
  base: FrameStyle;
  open: { background: boolean; padding: boolean; shadow: boolean; border: boolean };
  setCard: (id: "background" | "padding" | "shadow" | "border") => void;
  write: (patch: Partial<FrameStyle>, coalesce?: string) => void;
  colorRow: (title: string, css: string, apply: (v: string) => void, testId: string) => React.ReactNode;
  resetPadding: () => void;
  resetShadow: () => void;
  resetBorder: () => void;
  onRemove: () => void;
}> = ({ base, open, setCard, write, colorRow, resetPadding, resetShadow, resetBorder, onRemove }) => (
  <>
          <FrameCard
            testId="frame-card-padding"
            title="Padding"
            hint="Space around your video content"
            glyph={<GlyphPadding />}
            open={open.padding}
            onToggle={() => setCard("padding")}
            onReset={resetPadding}
          >
            <SliderField
              id="padding"
              label="Padding"
              value={base.padding}
              min={0}
              max={30}
              step={0.5}
              unit="%"
              dragStep={0.1}
              onCommit={(v) => write({ padding: v }, "frame:padding")}
            />
          </FrameCard>

          <FrameCard
            testId="frame-card-shadow"
            title="Shadow"
            hint="Add depth with drop shadows"
            glyph={<GlyphShadow />}
            open={open.shadow}
            onToggle={() => setCard("shadow")}
            onReset={resetShadow}
          >
            <SliderField
              id="shadowBlur"
              label="Blur"
              value={base.shadowBlur}
              min={0}
              max={200}
              step={1}
              unit="px"
              dragStep={1}
              onCommit={(v) => write({ shadowBlur: v }, "frame:shadowBlur")}
            />
            {/* Offset X/Y stacked, NOT the usual pairGrid: the sidebar is
                260px, so a two-up row leaves ~110px per cell and the label
                plus a 64px readout pushed the Y slider past the card edge
                (seen in the e2e screenshot, not predicted). */}
            <SliderField
              id="shadowOffsetX"
              label="Offset X"
              value={base.shadowOffsetX}
              min={-200}
              max={200}
              step={1}
              unit="px"
              dragStep={1}
              onCommit={(v) => write({ shadowOffsetX: v }, "frame:shadowOffsetX")}
            />
            <SliderField
              id="shadowOffsetY"
              label="Offset Y"
              value={base.shadowOffsetY}
              min={-200}
              max={200}
              step={1}
              unit="px"
              dragStep={1}
              onCommit={(v) => write({ shadowOffsetY: v }, "frame:shadowOffsetY")}
            />
            {colorRow("Color", base.shadowColor, (v) => write({ shadowColor: v }, "frame:shadowColor"), "frame-shadow-color")}
            {/* Stored 0..1, shown and scrubbed 0..100 like every other readout
                here: "80%" is what the reference design shows, and the /100
                keeps the schema's own bounds the only unit conversion. */}
            <SliderField
              id="shadowOpacity"
              label="Opacity"
              value={Math.round(base.shadowOpacity * 100)}
              min={0}
              max={100}
              step={1}
              unit="%"
              dragStep={1}
              onCommit={(v) => write({ shadowOpacity: v / 100 }, "frame:shadowOpacity")}
            />
          </FrameCard>

          <FrameCard
            testId="frame-card-border"
            title="Border"
            hint="Frame your video with a border"
            glyph={<GlyphBorder />}
            open={open.border}
            onToggle={() => setCard("border")}
            onReset={resetBorder}
          >
            <SliderField
              id="radius"
              label="Radius"
              value={base.radius}
              min={0}
              max={100}
              step={0.5}
              unit="px"
              dragStep={0.5}
              onCommit={(v) => write({ radius: v }, "frame:radius")}
            />
            <SliderField
              id="borderWidth"
              label="Thickness"
              value={base.borderWidth}
              min={0}
              max={20}
              step={0.5}
              unit="px"
              dragStep={0.1}
              onCommit={(v) => write({ borderWidth: v }, "frame:borderWidth")}
            />
            {colorRow("Color", base.borderColor, (v) => write({ borderColor: v }, "frame:borderColor"), "frame-border-color")}
          </FrameCard>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              data-testid="frame-reset-background"
              style={{ ...button, borderColor: "#2A2A33", color: "#EDEDF2" }}
              onClick={() => write({ background: defaultFrameStyle().background })}
            >
              Reset background
            </button>
            <button
              type="button"
              data-testid="frame-reset-frame"
              style={{ ...button, borderColor: "#2A2A33", color: "#EDEDF2" }}
              onClick={() => write({ ...FRAME_STYLE_DEFAULTS })}
            >
              Reset frame
            </button>
            <button
              type="button"
              data-testid="frame-remove"
              style={{ ...button, borderColor: "#2A2A33", color: "#FFE14D" }}
              onClick={onRemove}
            >
              Remove
            </button>
          </div>
  </>
);

function backgroundTabFor(type: Background["type"]): BackgroundKind {
  if (type === "image" || type === "color" || type === "gradient") return type;
  return "wallpaper";
}

const GradientStopSwatch: React.FC<{
  labelText: string;
  ariaLabel: string;
  testId: string;
  value: string;
  onChange: (value: string) => void;
}> = ({ labelText, ariaLabel, testId, value, onChange }) => (
  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
    <div
      style={{
        position: "relative",
        width: 28,
        height: 28,
        borderRadius: 6,
        background: value,
        border: "1px solid var(--border-default)",
        cursor: "pointer",
        overflow: "hidden",
        flexShrink: 0,
        boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)",
      }}
    >
      <input
        type="color"
        aria-label={ariaLabel}
        data-testid={testId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ position: "absolute", inset: -8, width: "200%", height: "200%", opacity: 0, cursor: "pointer" }}
      />
    </div>
    <span style={{ fontSize: 12, fontWeight: 500, color: "var(--text-primary)" }}>{labelText}</span>
  </div>
);

const BackgroundFrameSection: React.FC<{ edits: ReturnType<typeof useEdits> }> = ({ edits }) => {
  const [open, setOpen] = React.useState({
    background: true,
    padding: false,
    shadow: false,
    border: false,
  });
  const setCard = (id: keyof typeof open): void => setOpen((o) => ({ ...o, [id]: !o[id] }));

  const fs = edits.doc.frameStyle;
  const active = fs !== undefined;
  const base: FrameStyle = fs ?? defaultFrameStyle();
  const write = (patch: Partial<FrameStyle>, coalesce?: string): void =>
    edits.setFrameStyle({ ...base, ...patch }, coalesce);
  const bg = base.background;

  const [selectedTab, setSelectedTab] = React.useState<BackgroundKind | null>(null);
  const [dragging, setDragging] = React.useState(false);

  const currentTab: BackgroundKind = selectedTab ?? backgroundTabFor(bg.type);

  // `<input type="color">` only speaks #rrggbb, but borderColor and
  // shadowColor are stored as `rgba(...)` — fall back to white rather
  // than an invalid value the control would silently ignore.
  const swatch = (css: string): string => {
    const c = parseCssColor(css);
    if (!c) return "#ffffff";
    const h = (n: number) => n.toString(16).padStart(2, "0");
    return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
  };
  const seedBackground = (kind: "color" | "gradient" | "wallpaper"): Background => {
    switch (kind) {
      case "color":
        return { type: "color", color: "#ffffff" };
      case "gradient":
        return { type: "gradient", start: "#6366f1", end: "#9ca9ff", direction: "to bottom" };
      case "wallpaper":
        return { type: "wallpaper", file: wallpaperFile(1) };
    }
  };
  // A tab click turns the feature ON or switches what it shows; the footer's
  // Remove is the way back to a plain full-bleed video.
  const selectBackground = (kind: BackgroundKind): void => {
    setSelectedTab(kind);
    if (kind === "image") {
      if (!active) {
        edits.setFrameStyle(defaultFrameStyle());
      }
      return;
    }
    edits.setFrameStyle({
      ...(active ? base : defaultFrameStyle()),
      background: seedBackground(kind),
    });
  };
  const uploadBackground = (file: File): void => {
    const reader = new FileReader();
    reader.onerror = () => console.warn(`ossclip: could not read ${file.name}`);
    reader.onload = () => {
      void (async () => {
        const res = await fetch("/api/frame-background", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: file.name, data: String(reader.result) }),
        });
        if (!res.ok) {
          console.warn(`ossclip: background upload failed (${res.status})`);
          return;
        }
        const { file: stored } = (await res.json()) as { file: string };
        write({ background: { type: "image", file: stored } });
      })();
    };
    reader.readAsDataURL(file);
  };
  const TABS: ReadonlyArray<readonly [BackgroundKind, string]> = [
    ["wallpaper", "Wallpaper"],
    ["color", "Color"],
    ["gradient", "Gradient"],
    ["image", "Image"],
  ];
  const colorRow = (
    title: string,
    css: string,
    apply: (v: string) => void,
    testId: string,
  ): React.ReactNode => (
    <div style={row}>
      <span style={label}>{title}</span>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input
          type="color"
          aria-label={`${title} color`}
          data-testid={`${testId}-swatch`}
          value={swatch(css)}
          onChange={(e) => apply(e.target.value)}
          style={{
            width: 28,
            height: 28,
            border: "1px solid #2A2A33",
            borderRadius: 6,
            padding: 0,
            background: "none",
            flexShrink: 0,
          }}
        />
        <input
          aria-label={`${title} color value`}
          data-testid={`${testId}-text`}
          style={{ ...textInput, flex: 1, minWidth: 0 }}
          value={css}
          onChange={(e) => apply(e.target.value)}
        />
      </div>
    </div>
  );
  const resetPadding = (): void => write({ padding: FRAME_STYLE_DEFAULTS.padding });
  const resetShadow = (): void =>
    write({
      shadowBlur: FRAME_STYLE_DEFAULTS.shadowBlur,
      shadowOffsetX: FRAME_STYLE_DEFAULTS.shadowOffsetX,
      shadowOffsetY: FRAME_STYLE_DEFAULTS.shadowOffsetY,
      shadowColor: FRAME_STYLE_DEFAULTS.shadowColor,
      shadowOpacity: FRAME_STYLE_DEFAULTS.shadowOpacity,
    });
  const resetBorder = (): void =>
    write({
      radius: FRAME_STYLE_DEFAULTS.radius,
      borderWidth: FRAME_STYLE_DEFAULTS.borderWidth,
      borderColor: FRAME_STYLE_DEFAULTS.borderColor,
    });

  return (
    <div style={section} data-testid="frame-section">
      <span style={label}>Background &amp; frame</span>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "2px 0",
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-primary)" }}>
          Enable background
        </span>
        <label className="ossclip-switch" data-testid="frame-enable-switch">
          <input
            type="checkbox"
            role="switch"
            {...({ switch: "" } as Record<string, string>)}
            data-testid="frame-enable-toggle"
            aria-checked={active}
            checked={active}
            onChange={(e) => {
              if (e.target.checked) {
                edits.setFrameStyle(defaultFrameStyle());
              } else {
                setSelectedTab(null);
                edits.setFrameStyle(undefined);
              }
            }}
          />
          <span
            className="ossclip-switch-track"
            style={{
              background: active ? "var(--accent-select)" : "var(--bg-input)",
              borderColor: active ? "var(--accent-select)" : "var(--border-default)",
            }}
          >
            <span
              className="ossclip-switch-thumb"
              style={{
                transform: active ? "translateX(16px)" : "translateX(0px)",
                background: active ? "#ffffff" : "var(--text-muted)",
              }}
            />
          </span>
        </label>
      </div>

      {!active ? (
        <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.4 }} data-testid="frame-off-hint">
          Turn on to frame your video with wallpapers, solid colors, gradients, padding, shadows, and borders.
        </div>
      ) : (
        <>
          <FrameCard
            testId="frame-card-background"
            title="Background"
            hint="Choose how your video background looks"
            glyph={<GlyphBackground />}
            open={open.background}
            onToggle={() => setCard("background")}
          >
            {/* Responsive intrinsic pill tabs */}
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 4,
                background: "var(--bg-input)",
                padding: 3,
                borderRadius: 8,
                border: "1px solid var(--border-default)",
              }}
            >
              {TABS.map(([id, text]) => {
                const isSelected = active && currentTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`frame-tab-${id}`}
                    style={{
                      flex: "1 1 auto",
                      minWidth: "fit-content",
                      borderRadius: 9999,
                      padding: "5px 10px",
                      fontSize: 12,
                      fontWeight: isSelected ? 600 : 500,
                      textAlign: "center",
                      whiteSpace: "nowrap",
                      background: isSelected ? "var(--bg-elevated)" : "transparent",
                      color: isSelected ? "var(--text-primary)" : "var(--text-muted)",
                      border: isSelected ? "1px solid var(--border-strong)" : "1px solid transparent",
                      boxShadow: isSelected ? "0 1px 3px rgba(0, 0, 0, 0.4)" : "none",
                      cursor: "pointer",
                      transition: "background 0.15s ease, color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease",
                    }}
                    onClick={() => selectBackground(id)}
                  >
                    {text}
                  </button>
                );
              })}
            </div>

            <input
              id="frame-image-input"
              data-testid="frame-image-input"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              style={{ display: "none" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) uploadBackground(file);
              }}
            />

            {/* COLOR TAB */}
            <BackgroundTabPanels
              bg={bg}
              currentTab={currentTab}
              dragging={dragging}
              setDragging={setDragging}
              swatch={swatch}
              write={write}
              uploadBackground={uploadBackground}
            />
          </FrameCard>

          <FrameStyleCards
            base={base}
            open={open}
            setCard={setCard}
            write={write}
            colorRow={colorRow}
            resetPadding={resetPadding}
            resetShadow={resetShadow}
            resetBorder={resetBorder}
            onRemove={() => edits.setFrameStyle(undefined)}
          />
        </>
      )}
    </div>
  );
};

const ThemeField: React.FC<{
  id: string;
  value: string;
  isColor: boolean;
  onCommit: (v: string | number) => void;
}> = ({ id, value, isColor, onCommit }) => (
  <div style={row}>
    <span style={label}>{id}</span>
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      {isColor ? (
        <input
          type="color"
          aria-label={`${id} color`}
          value={value}
          onChange={(e) => onCommit(e.target.value)}
          style={{ width: 28, height: 28, border: "1px solid #2A2A33", borderRadius: 6, padding: 0, background: "none" }}
        />
      ) : null}
      <input
        aria-label={id}
        data-testid={`theme-${id}`}
        style={{ ...textInput, flex: 1 }}
        value={value}
        onChange={(e) => onCommit(isColor ? e.target.value : e.target.value)}
      />
    </div>
  </div>
);

/**
 * Precision editing to complement the drag-and-drop overlay. Dragging is
 * imprecise; typing a value (including `0`, to cleanly undo a nudge) goes
 * straight to `patchElement`/`patchTheme` rather than waiting on a blur.
 */

const RedactionBoxFields: React.FC<{
  r: NonNullable<InspectorProps["selectedRedaction"]>;
  commitRect: (key: "x" | "y" | "w" | "h", v: number) => void;
}> = ({ r, commitRect }) => (
        <div style={section}>
          <span style={label}>Box (source fractions)</span>
          <div style={pairGrid}>
            <NumberField
              id="blur-x"
              value={r.rect.x}
              min={0}
              max={1}
              dragStep={0.002}
              onCommit={(v) => commitRect("x", v)}
            />
            <NumberField
              id="blur-y"
              value={r.rect.y}
              min={0}
              max={1}
              dragStep={0.002}
              onCommit={(v) => commitRect("y", v)}
            />
          </div>
          <div style={pairGrid}>
            <NumberField
              id="blur-w"
              value={r.rect.w}
              min={0.005}
              max={1}
              dragStep={0.002}
              onCommit={(v) => commitRect("w", v)}
            />
            <NumberField
              id="blur-h"
              value={r.rect.h}
              min={0.005}
              max={1}
              dragStep={0.002}
              onCommit={(v) => commitRect("h", v)}
            />
          </div>
        </div>
);

const RedactionTimingSection: React.FC<{
  outStart: number | null;
  displayStart: number;
  displayEnd: number;
  commitTime: (edge: "start" | "end", v: number) => void;
  ph: number | undefined;
}> = ({ outStart, displayStart, displayEnd, commitTime, ph }) => (
        <div style={section}>
          <span style={label}>{outStart !== null ? "Timing (sec)" : "Source timing (sec)"}</span>
          <div style={pairGrid}>
            <NumberField
              id="blur-start"
              value={displayStart}
              min={0}
              dragStep={0.05}
              onCommit={(v) => commitTime("start", v)}
            />
            <NumberField
              id="blur-end"
              value={displayEnd}
              min={0.1}
              dragStep={0.05}
              onCommit={(v) => commitTime("end", v)}
            />
          </div>
          {ph !== undefined && outStart !== null ? (
            <div style={pairGrid}>
              <button
                data-testid="blur-set-start-playhead"
                style={button}
                onClick={() => {
                  blurActive();
                  commitTime("start", ph);
                }}
              >
                Start = playhead
              </button>
              <button
                data-testid="blur-set-end-playhead"
                style={button}
                onClick={() => {
                  blurActive();
                  commitTime("end", ph);
                }}
              >
                End = playhead
              </button>
            </div>
          ) : null}
        </div>
);

function computeRedactionTimePatch(
  r: NonNullable<InspectorProps["selectedRedaction"]>,
  outStart: number | null,
  outEnd: number | null,
  toSrc: (outSec: number) => number,
  kind: "start" | "end",
  outSec: number,
): { srcStart?: number; srcEnd?: number } {
  if (outStart !== null && outEnd !== null) {
    if (kind === "start") {
      const srcStart = toSrc(Math.max(0, Math.min(outEnd - 0.1, outSec)));
      const srcEnd = r.srcEnd > srcStart + 0.05 ? r.srcEnd : round3(srcStart + 0.1);
      return { srcStart, srcEnd };
    }
    const srcEnd = toSrc(Math.max(outStart + 0.1, outSec));
    const srcStart = r.srcStart < srcEnd - 0.05 ? r.srcStart : round3(Math.max(0, srcEnd - 0.1));
    return { srcStart, srcEnd };
  }
  return kind === "start"
    ? { srcStart: round3(Math.max(0, Math.min(r.srcEnd - 0.1, outSec))) }
    : { srcEnd: round3(Math.max(r.srcStart + 0.1, outSec)) };
}

function roundRedactionRect(rect: { x: number; y: number; w: number; h: number }) {
  const next = clampRedactionRect(rect);
  return {
    x: Math.round(next.x * 10000) / 10000,
    y: Math.round(next.y * 10000) / 10000,
    w: Math.round(next.w * 10000) / 10000,
    h: Math.round(next.h * 10000) / 10000,
  };
}

function isPlayheadOutside(
  ph: number | undefined,
  outStart: number | null,
  outEnd: number | null,
): boolean {
  if (ph === undefined || outStart === null || outEnd === null) return false;
  return ph < outStart || ph > outEnd;
}

function resolveRedactionWindow(
  r: NonNullable<InspectorProps["selectedRedaction"]>,
  resolvedRedactions: NonNullable<InspectorProps["resolvedRedactions"]>,
  playheadSec: InspectorProps["playheadSec"],
) {
  const spans = resolvedRedactions.filter((x) => x.id === r.id);
  const first = spans[0];
  const last = spans[spans.length - 1];
  const outStart = first ? first.outStart : null;
  const outEnd = last ? last.outEnd : null;
  const ph = playheadSec ? playheadSec() : undefined;
  return {
    outStart,
    outEnd,
    ph,
    outOfWindow: isPlayheadOutside(ph, outStart, outEnd),
    displayStart: outStart ?? r.srcStart,
    displayEnd: outEnd ?? r.srcEnd,
  };
}

function prepareRedactionView(
  r: NonNullable<InspectorProps["selectedRedaction"]>,
  props: InspectorProps,
) {
  const { edits, resolvedRedactions = [], autoRedactionIds, manualRedactionIds, onSelectRedaction, onSeekSec, toSourceSec = null, playheadSec } = props;
  const isAuto = Boolean(autoRedactionIds?.has(r.id));
  const isEditedAuto = isAuto && Boolean(manualRedactionIds?.has(r.id));
  const win = resolveRedactionWindow(r, resolvedRedactions, playheadSec);
  const toSrc = (outSec: number): number =>
    round3(Math.max(0, toSourceSec ? toSourceSec(outSec) : outSec));
  const commitTime = (kind: "start" | "end", outSec: number): void => {
    const patch = computeRedactionTimePatch(r, win.outStart, win.outEnd, toSrc, kind, outSec);
    edits.patchRedaction(r.id, patch, r, `redaction:${r.id}:time`);
  };
  const commitRect = (key: "x" | "y" | "w" | "h", v: number): void => {
    edits.patchRedaction(r.id, { rect: roundRedactionRect({ ...r.rect, [key]: v }) }, r, `redaction:${r.id}:${key}`);
  };
  return { r, edits, onSelectRedaction, onSeekSec, isAuto, isEditedAuto, ...win, commitTime, commitRect };
}

const RedactionStatusNotice: React.FC<{
  r: NonNullable<InspectorProps["selectedRedaction"]>;
  outStart: number | null;
  outEnd: number | null;
  outOfWindow: boolean;
  onSeekSec?: (sec: number) => void;
}> = ({ r, outStart, outEnd, outOfWindow, onSeekSec }) => {
  if (outStart === null) {
    return (
      <div style={{ fontSize: 12, color: "#FFE14D" }}>
        In cut footage: restore the cut or adjust source times ({r.srcStart.toFixed(2)}s –{" "}
        {r.srcEnd.toFixed(2)}s).
      </div>
    );
  }
  if (outOfWindow) {
    return (
      <div style={{ fontSize: 12, color: "#FFE14D" }}>
        Playhead is outside {outStart.toFixed(2)}s – {outEnd!.toFixed(2)}s.{" "}
        {onSeekSec ? (
          <button
            style={{ ...button, padding: "2px 6px", fontSize: 11, marginLeft: 4 }}
            onClick={() => {
              blurActive();
              onSeekSec(outStart);
            }}
          >
            Jump here
          </button>
        ) : null}
      </div>
    );
  }
  return (
    <div style={{ fontSize: 12, color: "#9A9AA3" }}>
      Drag or resize the dashed box on the video stage, or drag edges on the timeline.
    </div>
  );
};

const RedactionInspectorView: React.FC<{
  selectedRedaction: NonNullable<InspectorProps["selectedRedaction"]>;
  props: InspectorProps;
}> = ({ selectedRedaction, props }) => {
  const v = prepareRedactionView(selectedRedaction, props);
  const { r, edits, onSelectRedaction, isAuto, isEditedAuto } = v;
  const modeLabel = isEditedAuto ? "auto · edited" : isAuto ? "auto" : "manual";
  return (
    <div data-testid="redaction-inspector">
      <div style={section}>
        <span style={label}>Blur region</span>
        <div style={{ fontSize: 15, fontWeight: 700, fontFamily: "ui-monospace, monospace" }}>
          {r.id}{" "}
          <span style={{ fontSize: 11, fontWeight: 500, color: "#9A9AA3" }}>({modeLabel})</span>
        </div>
        <RedactionStatusNotice
          r={r}
          outStart={v.outStart}
          outEnd={v.outEnd}
          outOfWindow={v.outOfWindow}
          onSeekSec={v.onSeekSec}
        />
      </div>
      <div style={section}>
        <div style={row}>
          <span style={label}>Style</span>
          <select
            aria-label="Redaction style"
            data-testid="redaction-style"
            style={numberInput}
            value={r.style}
            onChange={(e) => edits.patchRedaction(r.id, { style: e.target.value as RedactionStyle }, r)}
          >
            {REDACTION_STYLES.map((st) => (
              <option key={st} value={st}>
                {st === "blur" ? "Blur" : st === "pixelate" ? "Pixelate" : "Solid black"}
              </option>
            ))}
          </select>
        </div>
        <div style={row}>
          <span style={label}>Label (optional)</span>
          <input
            type="text"
            aria-label="Redaction label"
            data-testid="redaction-label"
            style={textInput}
            placeholder="e.g. API key"
            value={r.label ?? ""}
            onChange={(e) =>
              edits.patchRedaction(r.id, { label: e.target.value }, r, `redaction:${r.id}:label`)
            }
          />
        </div>
      </div>
      <RedactionTimingSection
        outStart={v.outStart}
        displayStart={v.displayStart}
        displayEnd={v.displayEnd}
        commitTime={v.commitTime}
        ph={v.ph}
      />
      <RedactionBoxFields r={r} commitRect={v.commitRect} />
      <div style={section}>
        {isEditedAuto ? (
          <button
            data-testid="blur-reset-auto"
            style={button}
            onClick={() => {
              blurActive();
              edits.resetRedaction(r.id);
            }}
          >
            Reset to auto-detected
          </button>
        ) : null}
        <button
          data-testid="blur-delete"
          style={dangerButton}
          onClick={() => {
            blurActive();
            edits.removeRedaction(r.id, isAuto);
            onSelectRedaction?.(null);
          }}
        >
          {isAuto ? "Hide auto blur" : "Delete blur"}
        </button>
        <button
          data-testid="blur-done"
          style={button}
          onClick={() => {
            blurActive();
            onSelectRedaction?.(null);
          }}
        >
          Done
        </button>
      </div>
    </div>
  );
};

const SfxInspectorView: React.FC<{
  sfxMarker: NonNullable<InspectorProps["sfxMarker"]>;
  props: InspectorProps;
}> = ({ sfxMarker, props }) => {
  const { edits, sfxLibrary = [], sfxWordAtPlayhead = (): number | null => null } = props;
    // The selected sound effect. FIRST branch on purpose: an SFX selection is
    // exclusive with the scene/element one (App clears each when the other is
    // made), so reaching this at all means the lane owns the panel.
    const m = sfxMarker;
    const added = m.kind === "added";
    // The two write paths, chosen once here rather than at four call sites: a
    // PLANNED placement patches its `sfx.edits` entry against the plan (so a
    // field set back to what the model planned clears itself), an ADDED one
    // just rewrites its own record.
    const patch = (
      p: { word?: number; soundId?: string; gain?: number },
      coalesce?: string,
    ): void => {
      if (added) edits.patchSfxAdded(m.key, p, coalesce);
      else if (m.planned) edits.patchSfx(m.key, p, m.planned, coalesce);
    };
    return (
      <div>
        <div style={section}>
          <span style={label}>Sound effect</span>
          <div style={{ fontSize: 15, fontWeight: 700, fontFamily: "ui-monospace, monospace" }}>
            {m.soundId}
            {m.muted ? <span style={{ color: "#9A9AA3", fontWeight: 400 }}> (muted)</span> : null}
            {added ? <span style={{ color: "#9A9AA3", fontWeight: 400 }}> (added)</span> : null}
          </div>
          <div style={{ fontSize: 12, color: "#9A9AA3" }}>
            {/* The WORD, not a timecode: that is what the doc stores, and it
                is why the effect survives the next re-cut (the schema's
                recut-immune note). Drag the diamond to move it. */}
            anchored to word {m.word} · drag the diamond to retime
          </div>
        </div>
        <div style={section}>
          <div style={row}>
            <span style={label}>Sound</span>
            <select
              aria-label="Sound"
              data-testid="sfx-sound"
              style={numberInput}
              value={m.soundId}
              onChange={(e) => patch({ soundId: e.target.value })}
            >
              {soundOptions(sfxLibrary, m.soundId)}
            </select>
          </div>
          <button
            data-testid="sfx-preview"
            style={{ ...button, color: "#EDEDF2", borderColor: "#2A2A33" }}
            onClick={() => {
              blurActive();
              previewSound(m.soundId);
            }}
          >
            ▸ Hear it
          </button>
        </div>
        <div style={section}>
          {/* One scrub is one undo step (the B5 coalesce rule), and the value
              is the PLACEMENT's multiplier — the sound's own `gain` multiplies
              on top, once, at resolve time (`resolveSfxCues`). */}
          <div style={row}>
            <span style={label}>
              gain{"  "}
              <span style={{ color: "#EDEDF2" }}>{m.gain.toFixed(2)}×</span>
            </span>
            <input
              type="range"
              aria-label="Sound gain"
              data-testid="sfx-gain-slider"
              min={0}
              max={2}
              step={0.05}
              value={m.gain}
              onChange={(e) => patch({ gain: Number(e.target.value) }, `sfx:${m.key}:gain`)}
            />
          </div>
        </div>
        <div style={section}>
          {added ? (
            // No mute for an added placement: there is no plan entry left
            // behind for a ghost to negate, so deleting it splices the record
            // out (⌘Z is the way back, like every other edit here).
            <button
              data-testid="sfx-delete"
              style={button}
              onClick={() => {
                blurActive();
                edits.removeSfxAdded(m.key);
              }}
            >
              Delete this sound
            </button>
          ) : m.muted ? (
            <>
              <button
                data-testid="sfx-restore"
                style={{ ...button, color: "#EDEDF2", borderColor: "#2A2A33" }}
                onClick={() => {
                  blurActive();
                  edits.restoreSfx(m.key);
                }}
              >
                Restore this sound
              </button>
              <div style={{ fontSize: 12, color: "#9A9AA3", marginTop: 8 }}>
                Muted: it stays in the plan and out of the render.
              </div>
            </>
          ) : (
            <>
              {/* Deleting a PLANNED placement IS a mute: production.json holds
                  the model's plan and produce rewrites it every run, so the
                  only way to remove one is to negate it — which is also what
                  keeps it restorable (the `hideScene` contract). */}
              <button
                data-testid="sfx-mute"
                style={button}
                onClick={() => {
                  blurActive();
                  edits.muteSfx(m.key);
                }}
              >
                Delete this sound
              </button>
              <div style={{ fontSize: 12, color: "#9A9AA3", marginTop: 8 }}>
                It stays in the lane as a ghost you can restore.
              </div>
            </>
          )}
        </div>
        <SfxAddSection edits={edits} library={sfxLibrary} wordAtPlayhead={sfxWordAtPlayhead} />
      </div>
    );
};

function strikethroughLineValue(line: { struck?: boolean; mark?: string }): string {
  if (line.struck) return "struck";
  if (line.mark && line.mark !== "none") return line.mark;
  return "plain";
}

function resolveStrikethroughLine(
  cue: NonNullable<InspectorProps["cue"]>,
  elementId: string,
): { lines: unknown[]; idx: number; value: string } | null {
  if (cue.component !== "StrikethroughReveal") return null;
  const m = /^line-(\d+)$/.exec(elementId);
  const lines = cue.props?.lines;
  if (!m || !Array.isArray(lines)) return null;
  const idx = Number(m[1]);
  const line = lines[idx] as { text: string; struck?: boolean; mark?: string } | undefined;
  if (!line) return null;
  return { lines, idx, value: strikethroughLineValue(line) };
}

const StrikethroughLineStyleSection: React.FC<{
  sceneId: string;
  elementId: string;
  cue: NonNullable<InspectorProps["cue"]>;
  edits: InspectorProps["edits"];
}> = ({ sceneId, elementId, cue, edits }) => {
  const info = resolveStrikethroughLine(cue, elementId);
  if (!info) return null;
  const { lines, idx, value } = info;
  return (
    <div style={section}>
      <div style={row}>
        <span style={label}>Line style</span>
        <select
          aria-label="Line style"
          data-testid="line-style"
          style={numberInput}
          value={value}
          onChange={(e) => {
            const v = e.target.value;
            const next = lines.slice() as Array<Record<string, unknown>>;
            next[idx] = {
              ...(next[idx] as Record<string, unknown>),
              struck: v === "struck",
              mark: v === "cross" || v === "check" ? v : "none",
            };
            edits.patchProps(sceneId, { lines: next });
          }}
        >
          <option value="plain">plain</option>
          <option value="struck">struck through</option>
          <option value="cross">✗ wrong</option>
          <option value="check">✓ right</option>
        </select>
      </div>
    </div>
  );
};

const ElementTextSection: React.FC<{
  sceneId: string;
  elementId: string;
  cue: NonNullable<InspectorProps["cue"]>;
  edits: InspectorProps["edits"];
  text: string;
  multiline: boolean;
}> = ({ sceneId, elementId, cue, edits, text, multiline }) => (
  <div style={section}>
            <div style={row}>
              <span style={label}>Text</span>
              {(() => {
                // Same commit-on-change contract as every other field here
                // (see `blurTypingElement`'s comment in Overlay.tsx: fields
                // must never gate their write behind a blur) — shared so the
                // window textarea can't drift from the input's behavior.
                const commitText = (value: string) => {
                  const props = cue.props ?? {};
                  // Top-level string props patch directly; array-backed ids
                  // need buildArrayPatch to rewrite the right entry — a bare
                  // { [elementId]: text } there writes a key nothing reads.
                  const patch = /^(line|node|message|window|item)-\d+$/.test(elementId)
                    ? buildArrayPatch(elementId, props, value)
                    : { [elementId]: value };
                  if (patch) {
                    edits.patchProps(
                      sceneId,
                      patch,
                      `text:${sceneId}:${elementId}`,
                    );
                  }
                };
                return multiline ? (
                  <textarea
                    aria-label="Element text"
                    style={{ ...textInput, resize: "vertical", fontFamily: "inherit" }}
                    data-testid="element-text"
                    // One row per terminal line — buildArrayPatch's window
                    // arm clamps commits to the schema's 6 lines / 40 chars,
                    // so 6 rows always shows the whole window without scroll.
                    rows={Math.min(6, Math.max(2, text.split("\n").length))}
                    value={text}
                    onChange={(e) => commitText(e.target.value)}
                  />
                ) : (
                  <input
                    aria-label="Element text"
                    style={textInput}
                    data-testid="element-text"
                    value={text}
                    onChange={(e) => commitText(e.target.value)}
                  />
                );
              })()}
            </div>
          </div>
);

const ElementTransformSection: React.FC<{
  sceneId: string;
  elementId: string;
  transform: { dx?: number; dy?: number; scale?: number };
  edits: InspectorProps["edits"];
}> = ({ sceneId, elementId, transform, edits }) => {
  const scale = transform.scale ?? 1;
  return (
    <div style={section}>
      <div style={row}>
        <span style={label}>
          scale{"  "}
          <span style={{ color: "#EDEDF2" }}>{scale.toFixed(2)}×</span>
        </span>
        <input
          type="range"
          aria-label="Element scale"
          data-testid="el-scale-slider"
          min={0.1}
          max={3}
          step={0.01}
          value={scale}
          onChange={(e) =>
            edits.patchElement(sceneId, elementId, { scale: Number(e.target.value) }, `element:${sceneId}:${elementId}:scale`)
          }
        />
      </div>
      <div style={pairGrid}>
        <NumberField
          id="x"
          value={transform.dx ?? 0}
          dragStep={1}
          onCommit={(v) => edits.patchElement(sceneId, elementId, { dx: v }, `element:${sceneId}:${elementId}:dx`)}
        />
        <NumberField
          id="y"
          value={transform.dy ?? 0}
          dragStep={1}
          onCommit={(v) => edits.patchElement(sceneId, elementId, { dy: v }, `element:${sceneId}:${elementId}:dy`)}
        />
      </div>
      <NumberField
        id="scale"
        value={scale}
        min={0.05}
        max={4}
        dragStep={0.01}
        onCommit={(v) => edits.patchElement(sceneId, elementId, { scale: v }, `element:${sceneId}:${elementId}:scale`)}
      />
    </div>
  );
};

const ElementInspectorView: React.FC<{
  selection: { sceneId: string; elementId: string };
  cue: NonNullable<InspectorProps["cue"]>;
  props: InspectorProps;
}> = ({ selection, cue, props }) => {
  const { edits, onSelect } = props;
    const elementId = selection.elementId;
    const transform = cue.elements?.[elementId] ?? {};
    // The panel is where text editing LIVES now (R12 §49) — the inline
    // double-click input painted over the element it edited. `elementTextOf`
    // also reads the array-backed line-N/node-N/message-N/window-N ids, so
    // the panel covers everything the overlay input could reach. A window-N
    // (a TerminalMock window) reads its lines newline-joined and gets a
    // TEXTAREA below instead of the input: its lines carry no ids of their
    // own, so the single-line input left TerminalMock the one component
    // whose text could not be edited at all (field report 2026-08-07).
    const text = cue.props ? elementTextOf(elementId, cue.props) : null;
    const multiline = /^window-\d+$/.test(elementId);
    return (
      <div>
        <div style={section}>
          <span style={label}>Selected</span>
          <div style={{ fontSize: 15, fontWeight: 700, fontFamily: "ui-monospace, monospace" }}>
            {elementId}
          </div>
        </div>
        <StrikethroughLineStyleSection sceneId={selection.sceneId} elementId={elementId} cue={cue} edits={edits} />
        {text !== null ? (
          <ElementTextSection
            sceneId={selection.sceneId}
            elementId={elementId}
            cue={cue}
            edits={edits}
            text={text}
            multiline={multiline}
          />
        ) : null}
<ElementTransformSection sceneId={selection.sceneId} elementId={elementId} transform={transform} edits={edits} />
        <div style={section}>
          <button
            style={button}
            onClick={() => {
              blurActive();
              edits.clearElement(selection.sceneId, elementId);
            }}
          >
            Reset element
          </button>
          {/* Soft delete (PLAN Task 2), same shape as "Delete scene": the
              element goes `display:none` (`editStyle`, packages/scenes/src/
              editable.ts — the one chokepoint every leaf renders its edit
              style through), the remaining siblings close the gap on their
              own. Selection DROPS TO THE SCENE, not to nothing — see
              `onSelect`'s own doc comment for why the element-level
              selection specifically has to go — which lands the user
              straight on the SCENE panel's "Hidden elements" Restore list
              this same delete just populated, one click away from undoing
              it. Also the path that lets a user hide ChatMock's synthetic
              CTA bubble (`message-0` in keyword mode) — their call, not
              special-cased away. */}
          <button
            data-testid="delete-element"
            style={{ ...dangerButton, marginTop: 8 }}
            onClick={() => {
              blurActive();
              edits.hideElement(selection.sceneId, elementId);
              onSelect({ sceneId: selection.sceneId, elementId: null });
            }}
          >
            Delete element
          </button>
        </div>
      </div>
    );
};

const SceneGraphicAndCaptionsSection: React.FC<{
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  edits: InspectorProps["edits"];
  frame: InspectorProps["frame"];
  allSceneIds: InspectorProps["allSceneIds"];
  captionsHiddenByFlag: InspectorProps["captionsHiddenByFlag"];
  isPlain: boolean;
}> = ({ selection, cue, edits, frame, allSceneIds, captionsHiddenByFlag, isPlain }) => (
  <>
        {(() => {
          // Graphic box (R11 Task 2.10) — the precision fallback to the
          // stage handles. The effective rect is the hand-set override, the
          // routed rect the cue carries, the layout's own slot, or the
          // full-bleed fallback band (R13) — the same resolver SceneLayer
          // draws from, so this box is always the one on screen.
          if (isPlain) return null;
          const eff = graphicSlotFor(cue, frame);
          const boxPatch = (key: "x" | "y" | "w" | "h") => (v: number) =>
            edits.patchGraphicRect(
              selection.sceneId,
              clampGraphicRect({ ...eff, [key]: v }, frame),
              `box:${selection.sceneId}:${key}`,
            );
          return (
            <div style={section}>
              <span style={label}>Graphic box</span>
              <div style={{ fontSize: 12, color: "#9A9AA3" }}>
                Frame fractions, or drag the handles on the stage.
              </div>
              <div style={pairGrid}>
                <NumberField id="box-x" value={eff.x} min={0} max={1} dragStep={0.002} onCommit={boxPatch("x")} />
                <NumberField id="box-y" value={eff.y} min={0} max={1} dragStep={0.002} onCommit={boxPatch("y")} />
              </div>
              <div style={pairGrid}>
                <NumberField id="box-w" value={eff.w} min={0.08} max={1} dragStep={0.002} onCommit={boxPatch("w")} />
                <NumberField id="box-h" value={eff.h} min={0.05} max={1} dragStep={0.002} onCommit={boxPatch("h")} />
              </div>
              {edits.doc.scenes[selection.sceneId]?.graphicRect ? (
                <button
                  data-testid="reset-box"
                  style={button}
                  onClick={() => {
                    blurActive();
                    edits.clearGraphicRect(selection.sceneId);
                  }}
                >
                  Reset box
                </button>
              ) : null}
            </div>
          );
        })()}
        {(() => {
          if (captionsHiddenByFlag === true || edits.doc.captionsHidden === true) return null;
          // Caption position (R15 §56) and size (R16 §64) — per scene, with
          // the bulk fan-out the author actually asked for ("the captions
          // are too low for this whole video"). Shown for takes too:
          // captions run over them.
          const autoAnchor = layoutSlots(cue.layout, undefined, [], frame).captionAnchor;
          const effY = cue.captionY ?? autoAnchor;
          const effScale = cue.captionScale ?? 1;
          const sceneDoc = edits.doc.scenes[selection.sceneId];
          return (
            <div style={section}>
              <span style={label}>Captions</span>
              <div style={row}>
                <span style={label}>
                  position{"  "}
                  <span style={{ color: "#EDEDF2" }}>{effY.toFixed(2)}</span>
                </span>
                <input
                  type="range"
                  aria-label="Caption vertical position"
                  data-testid="caption-y-slider"
                  min={0.05}
                  max={0.95}
                  step={0.01}
                  value={effY}
                  onChange={(e) =>
                    edits.patchCaptionY(
                      selection.sceneId,
                      Number(e.target.value),
                      `captionY:${selection.sceneId}`,
                    )
                  }
                />
              </div>
              {/* Same shape as every other scale control (R12 §47): a
                  slider committing per tick under one coalesce key. */}
              <div style={row}>
                <span style={label}>
                  scale{"  "}
                  <span style={{ color: "#EDEDF2" }}>{effScale.toFixed(2)}×</span>
                </span>
                <input
                  type="range"
                  aria-label="Caption scale"
                  data-testid="caption-scale-slider"
                  min={0.2}
                  max={3}
                  step={0.01}
                  value={effScale}
                  onChange={(e) =>
                    edits.patchCaptionScale(
                      selection.sceneId,
                      Number(e.target.value),
                      `captionScale:${selection.sceneId}`,
                    )
                  }
                />
              </div>
              <NumberField
                id="caption-scale"
                value={effScale}
                min={0.2}
                max={3}
                dragStep={0.01}
                onCommit={(v) =>
                  edits.patchCaptionScale(selection.sceneId, v, `captionScale:${selection.sceneId}`)
                }
              />
              <button
                data-testid="caption-y-all"
                style={{ ...button, color: "#EDEDF2", border: "1px solid #2A2A33" }}
                title="Apply this scene's caption position and scale to every scene (one undo step)"
                onClick={() => {
                  blurActive();
                  edits.patchCaptionStyleAll(allSceneIds, { y: effY, scale: effScale });
                }}
              >
                Apply to all scenes
              </button>
              {sceneDoc?.captionY !== undefined || sceneDoc?.captionScale !== undefined ? (
                <button
                  data-testid="reset-caption-y"
                  style={button}
                  onClick={() => {
                    blurActive();
                    edits.clearCaptionStyle(selection.sceneId);
                  }}
                >
                  Reset captions
                </button>
              ) : null}
            </div>
          );
        })()}
  </>
);

const SLIDER_MOVE_KEYS = new Set([
  "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown",
]);

const SceneZoomSliderRow: React.FC<{
  sceneId: string;
  scale: number;
  onVideoPreview: InspectorProps["onVideoPreview"];
  commitScale: (el: HTMLInputElement) => void;
}> = ({ sceneId, scale, onVideoPreview, commitScale }) => (
  <div style={row}>
    <span style={label}>
      zoom{"  "}
      <span style={{ color: "#EDEDF2" }}>{scale.toFixed(2)}×</span>
    </span>
    <input
      type="range"
      aria-label="Video zoom"
      data-testid="zoom-slider"
      min={0.5}
      max={3}
      step={0.01}
      value={scale}
      onChange={(e) => onVideoPreview({ sceneId, patch: { scale: Number(e.target.value) } })}
      onPointerUp={(e) => commitScale(e.target as HTMLInputElement)}
      onKeyUp={(e) => {
        if (SLIDER_MOVE_KEYS.has(e.key)) commitScale(e.target as HTMLInputElement);
      }}
    />
  </div>
);

function readVideoFramingValues(video: SceneCue["video"]) {
  return {
    scale: video?.scale ?? 1,
    dx: video?.dx ?? 0,
    dy: video?.dy ?? 0,
    autoZoom: video?.autoZoom !== false,
  };
}

const SceneVideoFramingSection: React.FC<{
  sceneId: string;
  video: NonNullable<InspectorProps["cue"]>["video"];
  edits: InspectorProps["edits"];
  onVideoPreview: InspectorProps["onVideoPreview"];
}> = ({ sceneId, video, edits, onVideoPreview }) => {
  const { scale, dx, dy, autoZoom } = readVideoFramingValues(video);
  const commitScale = (el: HTMLInputElement) => {
    edits.patchVideo(sceneId, { scale: Number(el.value) }, `video:${sceneId}:scale`);
    onVideoPreview(null);
  };
  return (
    <div style={section}>
      <span style={label}>Video framing</span>
      <SceneZoomSliderRow sceneId={sceneId} scale={scale} onVideoPreview={onVideoPreview} commitScale={commitScale} />
      <label
        style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, color: "#9A9AA3", cursor: "pointer" }}
      >
        <input
          type="checkbox"
          data-testid="auto-zoom"
          checked={autoZoom}
          onChange={(e) => edits.patchVideo(sceneId, { autoZoom: e.target.checked })}
        />
        auto zoom (the slow push composes on top of your zoom)
      </label>
      <div style={{ fontSize: 12, color: "#9A9AA3" }}>Pan: drag the picture on the stage.</div>
      <NumberField
        id="scale"
        value={scale}
        min={0.05}
        max={4}
        dragStep={0.01}
        onCommit={(v) => edits.patchVideo(sceneId, { scale: v }, `video:${sceneId}:scale`)}
      />
      <div style={pairGrid}>
        <NumberField
          id="dx"
          value={dx}
          dragStep={1}
          onCommit={(v) => edits.patchVideo(sceneId, { dx: v }, `video:${sceneId}:dx`)}
        />
        <NumberField
          id="dy"
          value={dy}
          dragStep={1}
          onCommit={(v) => edits.patchVideo(sceneId, { dy: v }, `video:${sceneId}:dy`)}
        />
      </div>
      {video ? (
        <button
          style={button}
          onClick={() => {
            blurActive();
            edits.clearVideo(sceneId);
          }}
        >
          Reset framing
        </button>
      ) : null}
    </div>
  );
};

const SceneAudioSection: React.FC<{
  sceneId: string;
  volume: number;
  edits: InspectorProps["edits"];
}> = ({ sceneId, volume, edits }) => (
  <div style={section}>
    <span style={label}>Audio</span>
    <div style={row}>
      <span style={label}>
        volume{"  "}
        <span style={{ color: "#EDEDF2" }}>
          {Math.round(volume * 100)}%
          {volume === 0 ? " · muted" : ""}
        </span>
      </span>
    </div>
    <input
      type="range"
      aria-label="Video volume"
      data-testid="volume-slider"
      min={0}
      max={4}
      step={0.05}
      value={volume}
      onChange={(e) =>
        edits.patchVideo(sceneId, { volume: Number(e.target.value) }, `video:${sceneId}:volume`)
      }
    />
    <div style={{ fontSize: 12, color: "#9A9AA3" }}>
      This window only, for a clip recorded quieter than the rest. Above 100% amplifies (preview
      and render); very high boosts also raise the recording's noise floor.
    </div>
  </div>
);

const ScenePipBubbleSection: React.FC<{
  sceneId: string;
  cue: NonNullable<InspectorProps["cue"]>;
  frame: InspectorProps["frame"];
  edits: InspectorProps["edits"];
}> = ({ sceneId, cue, frame, edits }) => {
  const slot = layoutSlots("pip-bubble", undefined, [], frame).video;
  const pip = cue.pip ?? {};
  const roundness = pip.cornerRadius ?? slot.cornerRadius;
  return (
    <div style={section}>
      <span style={label}>PiP bubble</span>
      <div style={row}>
        <span style={label}>
          roundness{"  "}
          <span style={{ color: "#EDEDF2" }}>{roundness.toFixed(2)}</span>
        </span>
        <input
          type="range"
          aria-label="PiP roundness"
          data-testid="pip-roundness"
          min={0}
          max={1}
          step={0.01}
          value={roundness}
          onChange={(e) =>
            edits.patchPip(sceneId, { cornerRadius: Number(e.target.value) }, `pip:${sceneId}:cornerRadius`)
          }
        />
      </div>
      <div style={pairGrid}>
        <NumberField
          id="pip-x"
          value={pip.x ?? slot.rect.x}
          min={0}
          max={1 - slot.rect.w}
          dragStep={0.002}
          onCommit={(v) => edits.patchPip(sceneId, { x: v }, `pip:${sceneId}:x`)}
        />
        <NumberField
          id="pip-y"
          value={pip.y ?? slot.rect.y}
          min={0}
          max={1 - slot.rect.h}
          dragStep={0.002}
          onCommit={(v) => edits.patchPip(sceneId, { y: v }, `pip:${sceneId}:y`)}
        />
      </div>
      {cue.pip ? (
        <button
          data-testid="reset-pip"
          style={button}
          onClick={() => {
            blurActive();
            edits.clearPip(sceneId);
          }}
        >
          Reset bubble
        </button>
      ) : null}
    </div>
  );
};

const SceneVideoAudioSection: React.FC<{
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  props: InspectorProps;
  isPlain: boolean;
}> = ({ selection, cue, props, isPlain }) => {
  const { edits, frame, allSceneIds, captionsHiddenByFlag, onVideoPreview } = props;
  return (
    <>
      <SceneVideoFramingSection
        sceneId={selection.sceneId}
        video={cue.video}
        edits={edits}
        onVideoPreview={onVideoPreview}
      />
      <SceneAudioSection sceneId={selection.sceneId} volume={cue.video?.volume ?? 1} edits={edits} />
      {cue.layout === "pip-bubble" ? (
        <ScenePipBubbleSection sceneId={selection.sceneId} cue={cue} frame={frame} edits={edits} />
      ) : null}
      <SceneGraphicAndCaptionsSection
        selection={selection}
        cue={cue}
        edits={edits}
        frame={frame}
        allSceneIds={allSceneIds}
        captionsHiddenByFlag={captionsHiddenByFlag}
        isPlain={isPlain}
      />
    </>
  );
};

function commitSceneChunkCut(args: {
  cue: NonNullable<InspectorProps["cue"]>;
  edits: InspectorProps["edits"];
  fromLive: (sec: number) => number;
  hasOldClockPreimage: (liveSec: number) => boolean;
  toSourceSec: ((liveSec: number) => number) | null;
  onClockRefused: (message: string) => void;
}): void {
  const { cue, edits, fromLive, hasOldClockPreimage, toSourceSec, onClockRefused } = args;
  const range = cutRangeToOldClock({ fromLive, hasOldClockPreimage }, cue.startSec, cue.endSec);
  if (toSourceSec !== null) {
    const src = { startSec: round3(toSourceSec(cue.startSec)), endSec: round3(toSourceSec(cue.endSec)) };
    const record =
      range.kind === "degenerate"
        ? { startSec: fromLive(cue.startSec), endSec: fromLive(cue.endSec) }
        : { startSec: range.startSec, endSec: range.endSec };
    edits.cutChunk(record.startSec, record.endSec, src);
    return;
  }
  if (range.kind === "degenerate") {
    onClockRefused(
      "Can't cut this window: it isn't in the last render yet. Render once (or re-remove the pause) to cut it.",
    );
    return;
  }
  if (range.kind === "shrunk") console.warn(`ossclip cut preview: ${range.report}`);
  edits.cutChunk(range.startSec, range.endSec);
}

const SceneHiddenElementsSection: React.FC<{
  hiddenElements: Array<{ id: string; owningSceneId: string }>;
  edits: InspectorProps["edits"];
}> = ({ hiddenElements, edits }) => {
  if (hiddenElements.length === 0) return null;
  return (
    <div style={section}>
      <span style={label}>Hidden elements</span>
      {hiddenElements.map(({ id, owningSceneId }) => (
        <div
          key={id}
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
        >
          <span style={{ fontSize: 13, fontFamily: "ui-monospace, monospace", color: "#C9C9D4" }}>
            {id}
          </span>
          <button
            data-testid={`restore-element-${id}`}
            style={{ ...button, color: "#5FBF77", border: "1px solid #24402c", padding: "4px 8px" }}
            onClick={() => {
              blurActive();
              edits.restoreElement(owningSceneId, id);
            }}
          >
            Restore
          </button>
        </div>
      ))}
    </div>
  );
};

const SceneTimingActionsSection: React.FC<{
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  props: InspectorProps;
  isPlain: boolean;
  hiddenElements: Array<{ id: string; owningSceneId: string }>;
  fromLive: (sec: number) => number;
  hasOldClockPreimage: (liveSec: number) => boolean;
  toSourceSec: ((liveSec: number) => number) | null;
  onClockRefused: (message: string) => void;
}> = (p) => {
  const { selection, cue, isPlain, hiddenElements } = p;
  const { edits, anchorText } = p.props;
  const timingStatus = isPlain
    ? "Derived from the cut (not movable)"
    : cue.pinned
      ? "Pinned to these times"
      : "Tracking transcript";
  return (
    <>
      <div style={section}>
        <span style={label}>Timing</span>
        <div
          data-testid="timing-range"
          style={{ fontSize: 13, fontFamily: "ui-monospace, 'SF Mono', monospace" }}
        >
          {cue.startSec.toFixed(2)}s – {cue.endSec.toFixed(2)}s
          <span style={{ color: "#9A9AA3" }}>
            {"  "}({(cue.endSec - cue.startSec).toFixed(2)}s)
          </span>
        </div>
        <div style={{ fontSize: 12, color: cue.pinned ? "#FFE14D" : "#9A9AA3" }}>{timingStatus}</div>
        {!cue.pinned && anchorText ? (
          <div style={{ fontSize: 12, color: "#9A9AA3", fontStyle: "italic" }}>“{anchorText}”</div>
        ) : null}
        {cue.pinned ? (
          <button
            style={button}
            onClick={() => {
              blurActive();
              edits.clearTiming(selection.sceneId);
            }}
          >
            Un-pin (re-anchor to words)
          </button>
        ) : null}
      </div>
      {!isPlain ? (
        <div style={section}>
          <button
            data-testid="delete-scene"
            style={button}
            onClick={() => {
              blurActive();
              edits.hideScene(selection.sceneId);
            }}
          >
            Delete scene
          </button>
        </div>
      ) : null}
      <SceneHiddenElementsSection hiddenElements={hiddenElements} edits={edits} />
      <div style={section}>
        <div style={{ fontSize: 12, color: "#9A9AA3" }}>
          Removes this window from the output. The preview stops playing it immediately — Restore
          lives on the seam it leaves on the timeline.
        </div>
        <button
          data-testid="cut-chunk"
          style={button}
          onClick={() => {
            blurActive();
            commitSceneChunkCut({ cue, edits, fromLive: p.fromLive, hasOldClockPreimage: p.hasOldClockPreimage, toSourceSec: p.toSourceSec, onClockRefused: p.onClockRefused });
          }}
        >
          Delete this chunk
        </button>
      </div>
    </>
  );
};

const IDENTITY_FROM_LIVE = (sec: number): number => sec;
const ALWAYS_PREIMAGE = (): boolean => true;
const NOOP_REFUSED = (): void => {};

const SceneMarkedCutView: React.FC<{
  sceneId: string;
  isPlain: boolean;
  startSec: number;
  endSec: number;
  onRestore: () => void;
}> = ({ sceneId, isPlain, startSec, endSec, onRestore }) => (
  <div>
    <div style={section}>
      <span style={label}>{isPlain ? "Take" : "Scene"}</span>
      <div style={{ fontSize: 15, fontWeight: 700, fontFamily: "ui-monospace, monospace" }}>
        {sceneId} <span style={{ color: "#9A9AA3", fontWeight: 400 }}>(marked for removal)</span>
      </div>
      <div style={{ fontSize: 12, color: "#9A9AA3" }}>
        {startSec.toFixed(2)}s – {endSec.toFixed(2)}s ({(endSec - startSec).toFixed(2)}s) — dropped on
        the next produce/Render.
      </div>
    </div>
    <div style={section}>
      <button
        data-testid="restore-chunk"
        style={{ ...button, color: "#5FBF77", border: "1px solid #24402c" }}
        onClick={() => {
          blurActive();
          onRestore();
        }}
      >
        Restore chunk
      </button>
    </div>
  </div>
);

function findRestorableScenes(
  isPlain: boolean,
  deletedScenes: NonNullable<InspectorProps["deletedScenes"]>,
  cue: NonNullable<InspectorProps["cue"]>,
) {
  if (!isPlain) return [];
  return deletedScenes.filter((g) => {
    const mid = (g.startSec + g.endSec) / 2;
    return mid >= cue.startSec && mid < cue.endSec;
  });
}

function collectHiddenElements(
  elements: SceneCue["elements"],
  sceneId: string,
  scenes: InspectorProps["edits"]["doc"]["scenes"],
): Array<{ id: string; owningSceneId: string }> {
  return Object.entries(elements ?? {})
    .filter(([, e]) => e.hidden === true)
    .map(([id]) => {
      const ownHidden = scenes[sceneId]?.elements[id]?.hidden === true;
      return { id, owningSceneId: ownHidden ? sceneId : splitRootId(sceneId) };
    });
}

const SceneHeaderSection: React.FC<{
  sceneId: string;
  isPlain: boolean;
  cue: NonNullable<InspectorProps["cue"]>;
  playheadSec: InspectorProps["playheadSec"];
}> = ({ sceneId, isPlain, cue, playheadSec }) => {
  const ph = playheadSec?.();
  const outside = ph !== undefined && (ph < cue.startSec || ph >= cue.endSec);
  return (
    <div style={section}>
      <span style={label}>{isPlain ? "Take" : "Scene"}</span>
      <div style={{ fontSize: 15, fontWeight: 700, fontFamily: "ui-monospace, monospace" }}>
        {sceneId}
      </div>
      {outside ? (
        <div data-testid="playhead-outside-hint" style={{ fontSize: 12, color: "#FFE14D" }}>
          The playhead is outside this block. Edits here preview once
          playback enters its window.
        </div>
      ) : null}
      {isPlain ? (
        <div style={{ fontSize: 12, color: "#9A9AA3" }}>
          A continuous stretch of the talking head with no graphic. Frame it
          below; its window follows the cut.
        </div>
      ) : null}
    </div>
  );
};

const SceneRestorableList: React.FC<{
  restorableScenes: NonNullable<InspectorProps["deletedScenes"]>;
  edits: InspectorProps["edits"];
}> = ({ restorableScenes, edits }) => {
  if (restorableScenes.length === 0) return null;
  return (
    <div style={section}>
      <span style={label}>Deleted here</span>
      {restorableScenes.map((g) => (
        <React.Fragment key={g.id}>
          <div style={{ fontSize: 12, color: "#9A9AA3" }}>
            <span style={{ fontFamily: "ui-monospace, monospace" }}>{g.id}</span>
            {". Its graphic is off, so the window plays as this take."}
          </div>
          <button
            data-testid={`restore-scene-${g.id}`}
            style={{ ...button, color: "#5FBF77", border: "1px solid #24402c" }}
            onClick={() => {
              blurActive();
              edits.restoreScene(g.id);
            }}
          >
            Restore {g.id}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
};

const SceneScalarPropControlRow: React.FC<{
  sceneId: string;
  control: ReturnType<typeof scalarPropControls>[number];
  rawValue: unknown;
  edits: InspectorProps["edits"];
}> = ({ sceneId, control, rawValue, edits }) => {
  if (control.kind === "boolean") {
    const checked = typeof rawValue === "boolean" ? rawValue : control.fallback === true;
    return (
      <div style={row}>
        <span style={label}>{control.key}</span>
        <input
          type="checkbox"
          aria-label={control.key}
          data-testid={`prop-${control.key}`}
          checked={checked}
          onChange={(e) => edits.patchProps(sceneId, { [control.key]: e.target.checked })}
        />
      </div>
    );
  }
  const options = control.options ?? [];
  const value = String(rawValue ?? options[0] ?? "");
  return (
    <div style={row}>
      <span style={label}>{control.key}</span>
      <select
        aria-label={control.key}
        style={numberInput}
        data-testid={`prop-${control.key}`}
        value={value}
        onChange={(e) => edits.patchProps(sceneId, { [control.key]: e.target.value })}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </div>
  );
};

function resolveClockCallbacks(props: InspectorProps) {
  return {
    fromLive: props.fromLive ?? IDENTITY_FROM_LIVE,
    hasOldClockPreimage: props.hasOldClockPreimage ?? ALWAYS_PREIMAGE,
    onClockRefused: props.onClockRefused ?? NOOP_REFUSED,
  };
}

const SceneInspectorView: React.FC<{
  selection: NonNullable<InspectorProps["selection"]>;
  cue: NonNullable<InspectorProps["cue"]>;
  props: InspectorProps;
}> = ({ selection, cue, props }) => {
  const { edits, onSelect, deletedScenes = [], playheadSec, toSourceSec = null } = props;
  const { fromLive, hasOldClockPreimage, onClockRefused } = resolveClockCallbacks(props);
    const isPlain = cue.kind === "plain";
    // Deleted scenes whose window this cue covers (field report 2026-08-31,
    // second round): a hidden scene is not selectable anywhere any more —
    // App remaps such a selection to the take `fillPlainCues` minted, which
    // is the cue the player actually reads, so the framing/caption controls
    // WORK (edits keyed to the deleted id landed nowhere). Restore rides
    // this take's panel as a chip per covered scene.
    const restorableScenes = findRestorableScenes(isPlain, deletedScenes, cue);
    // A cut chunk, NOT YET APPLIED (PLAN 2026-08-04 Task 4c; keyed to
    // `src`-LESS cuts only per the review fix wave's finding 1): matched by
    // exact window equality against `cue`'s OWN startSec/endSec. Safe as
    // exact equality (not a tolerance) because both numbers trace back to
    // the SAME value with no arithmetic in between — `cutChunk` writes the
    // cue's window verbatim, and `live` (App.tsx) never reads `doc.cuts`, so
    // the cue's own window cannot have drifted out from under the match
    // within a session. Restore is the ONLY offer here, same reasoning as
    // the hidden-scene branch above: this UI exposes no way to edit a cut's
    // range, so there is nothing else this view needs to show.
    //
    // `c.src === undefined` is load-bearing, not incidental, and the
    // cut-review rework only widened what it excludes: once ANY writer
    // resolves `src` — a past produce, or "Delete this chunk" itself now —
    // `startSec`/`endSec` are a HISTORICAL record only (schema comment on
    // `OverrideDocSchema.cuts`, packages/core/src/overrides.ts) and the
    // material at that window is GONE from the output the user is watching
    // (produce removed it, or the live preview subtracted it). A live cue's
    // window landing on the same numbers by coincidence (a re-plan, a later
    // independent cut) is unrelated content, not "this block is still marked
    // for removal". So this branch — and the "marked for removal" copy under
    // it — now serves LEGACY src-less entries only; every applied cut's
    // Restore lives on its Timeline seam marker (`Timeline.tsx`'s
    // `cutSeamHit`), which this must never shadow.
    //
    // `findIndex`, not `find` (fix round 2, re-review): `restoreChunk` is
    // keyed by INDEX, not a window match, precisely because a src-anchored
    // and a src-less entry can share this exact window (the seam-
    // coincidence case `cutChunk`'s own comment in useEdits.ts documents) —
    // a window-filter restore would delete BOTH, including one this branch
    // never even matched. The index found here identifies exactly the
    // src-less entry this view is offering Restore for.
    const activeCutIndex = edits.doc.cuts.findIndex(
      (c) => c.src === undefined && c.startSec === cue.startSec && c.endSec === cue.endSec,
    );
    if (activeCutIndex !== -1) {
      return (
        <SceneMarkedCutView
          sceneId={selection.sceneId}
          isPlain={isPlain}
          startSec={cue.startSec}
          endSec={cue.endSec}
          onRestore={() => edits.restoreChunk(activeCutIndex)}
        />
      );
    }
    // Elements this scene's user hid one at a time (PLAN Task 2) — plain
    // takes have no `cue.elements` at all (no component, nothing to key an
    // id against), so this is naturally empty for them. Hidden elements are
    // unselectable on stage by construction (`display:none` drops them out
    // of `elementFromPoint`'s hit chain), so this list — mirroring the
    // scene-level ghost/Restore pattern above — is the ONLY way back to one
    // short of hand-editing overrides.json. Computed here, past both early
    // returns above — dead weight in either of those views, which never
    // render it (review fix wave, PLAN Task 2).
    const hiddenElements = collectHiddenElements(cue.elements, selection.sceneId, edits.doc.scenes);
    return (
      <div>
        <SceneHeaderSection
          sceneId={selection.sceneId}
          isPlain={isPlain}
          cue={cue}
          playheadSec={playheadSec}
        />
        <SceneRestorableList restorableScenes={restorableScenes} edits={edits} />
        <div style={section}>
          {!isPlain && cue.component ? (
            <div style={row}>
              <span style={label}>Component</span>
              {/* Swapping the component re-resolves props against the NEW
                  component's defaults (see `applyOverrides`) — the producer's
                  old props were shaped for a different schema and don't carry
                  over, so the swap renders something coherent instead of an
                  invalid scene. */}
              <select
                aria-label="Scene component"
                style={numberInput}
                value={cue.component}
                onChange={(e) =>
                  edits.patchComponent(
                    selection.sceneId,
                    e.target.value as NonNullable<SceneCue["component"]>,
                  )
                }
              >
                {SceneComponentIdSchema.options.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {/* Props the Text field cannot reach (§153): it renders only for
              string props, so a component's booleans had no control anywhere
              in the UI and were reachable only by hand-editing overrides.json.
              Derived from the component's own schema rather than listed here,
              so a component that gains one gets a control the day it lands —
              hand-wiring is what let ScreenshotFrame ship an edit id naming no
              prop at all. */}
          {!isPlain && cue.component
            ? scalarPropControls(cue.component).map((control) => (
                <SceneScalarPropControlRow
                  key={control.key}
                  sceneId={selection.sceneId}
                  control={control}
                  rawValue={cue.props?.[control.key]}
                  edits={edits}
                />
              ))
            : null}
          <div style={row}>
            <span style={label}>Layout</span>
            <select
              style={numberInput}
              aria-label="Scene layout"
              data-testid="layout-select"
              value={cue.layout}
              onChange={(e) => edits.patchLayout(selection.sceneId, e.target.value as SceneCue["layout"])}
            >
              {LayoutSchema.options.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </div>
        </div>
        <SceneVideoAudioSection
          selection={selection}
          cue={cue}
          props={props}
          isPlain={isPlain}
        />
        <SceneTimingActionsSection
          selection={selection}
          cue={cue}
          props={props}
          isPlain={isPlain}
          hiddenElements={hiddenElements}
          fromLive={fromLive}
          hasOldClockPreimage={hasOldClockPreimage}
          toSourceSec={toSourceSec}
          onClockRefused={onClockRefused}
        />
      </div>
    );
};

const ProjectColorGradeSection: React.FC<{
  edits: InspectorProps["edits"];
  lutMenu: NonNullable<InspectorProps["lutMenu"]>;
}> = ({ edits, lutMenu }) => (
  <>
      {(() => {
        // Color grade — doc-global like the Captions switch above (one look
        // for the whole video, `OverrideDocSchema.colorGrade`), so it lives
        // on the no-selection panel. The dropdown maps the key's three
        // states EXACTLY (colorPanel.ts owns the mapping): "Default" deletes
        // the key, "Off" stores `false`, a look stores an object.
        const docGrade = edits.doc.colorGrade;
        const eff = effectiveGrade(docGrade, lutMenu.configGrade);
        // A slider write is the whole effective grade with one field changed
        // — on an inherited default this PROMOTES it to an editor override,
        // which is the only layer produce lets outlive the next run.
        const slide = (field: string, v: number): void => {
          if (eff === null) return;
          edits.setColorGrade({ ...eff, [field]: v }, `colorGrade:${field}`);
        };

        const sliders = eff === null ? null : gradeSliderState(eff);
        return (
          <div style={section} data-testid="color-section">
            <span style={label}>Color</span>
            <select
              aria-label="Color grade"
              data-testid="grade-source"
              style={numberInput}
              value={gradeSourceValue(docGrade, lutMenu.configGrade)}
              onChange={(e) => edits.setColorGrade(gradeForSource(e.target.value, docGrade))}
            >
              <option value="off">Off</option>
              {lutMenu.configGrade !== null ? (
                <option value="default">Default ({configGradeName(lutMenu.configGrade)})</option>
              ) : null}
              {GRADE_PRESET_IDS.map((id) => (
                <option key={id} value={`preset:${id}`}>
                  {id}
                </option>
              ))}
              {lutMenu.items.map((l) => (
                <option key={l.file} value={`lut:${l.file}`}>
                  {l.title} (.cube)
                </option>
              ))}
            </select>
            {eff !== null && eff.lut !== undefined ? (
              // A .cube bakes into the mezzanine at render time — there is no
              // browser-side 3D LUT to preview with, and faking one would
              // show a grade no render produces (colorPanel.ts's
              // `liveGradeSpec` is where the preview declines).
              <div data-testid="grade-lut-note" style={{ fontSize: 12, color: "#9A9AA3" }}>
                LUT grades apply on the next render; the preview stays ungraded.
              </div>
            ) : null}
            {sliders !== null ? (
              <>
                <GradeSlider id="intensity" value={sliders.intensity} min={0} max={1} step={0.01} onCommit={(v) => slide("intensity", v)} />
                <GradeSlider id="exposure" value={sliders.exposure} min={-2} max={2} step={0.05} onCommit={(v) => slide("exposure", v)} />
                <GradeSlider id="temperature" value={sliders.temperature} min={-100} max={100} step={1} onCommit={(v) => slide("temperature", v)} />
                <GradeSlider id="saturation" value={sliders.saturation} min={0} max={2} step={0.01} onCommit={(v) => slide("saturation", v)} />
                <GradeSlider id="contrast" value={sliders.contrast} min={0} max={2} step={0.01} onCommit={(v) => slide("contrast", v)} />
              </>
            ) : null}
            {lutMenu.issues.length > 0 ? (
              // A ~/.ossclip/luts author's only surface — the sfx panel's
              // show-don't-swallow rule for pack issues, applied to LUTs.
              <div data-testid="grade-lut-issues" style={{ fontSize: 12, color: "#FFE14D" }}>
                {lutMenu.issues.map((i) => `${i.file}: ${i.message}`).join(" · ")}
              </div>
            ) : null}
          </div>
        );
      })()}
      <BackgroundFrameSection edits={edits} />
  </>
);

const ProjectRedactionsSection: React.FC<{
  edits: InspectorProps["edits"];
  redactions: NonNullable<InspectorProps["redactions"]>;
  resolvedRedactions: NonNullable<InspectorProps["resolvedRedactions"]>;
  redactionSelection: string | null;
  onSelectRedaction: InspectorProps["onSelectRedaction"];
  autoRedactionIds: InspectorProps["autoRedactionIds"];
  hiddenAutoRedactions: NonNullable<InspectorProps["hiddenAutoRedactions"]>;
  onAddBlur: InspectorProps["onAddBlur"];
  onSeekSec: InspectorProps["onSeekSec"];
}> = ({
  edits,
  redactions,
  resolvedRedactions,
  redactionSelection,
  onSelectRedaction,
  autoRedactionIds,
  hiddenAutoRedactions,
  onAddBlur,
  onSeekSec,
}) => (
      <div style={section} data-testid="redactions-section">
        <span style={label}>Blur & Redactions</span>
        {onAddBlur ? (
          <button
            data-testid="add-blur-button"
            style={{ ...button, color: "#EDEDF2", borderColor: "#2A2A33" }}
            onClick={() => {
              blurActive();
              onAddBlur();
            }}
          >
            + Add blur at playhead
          </button>
        ) : null}
        {redactions.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {redactions.map((r) => {
              const span = resolvedRedactions.find((x) => x.id === r.id);
              const isAuto = autoRedactionIds?.has(r.id) ?? false;
              const selected = redactionSelection === r.id;
              return (
                <button
                  key={r.id}
                  data-testid={`redaction-item-${r.id}`}
                  style={{
                    ...button,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    textAlign: "left",
                    borderColor: selected ? "#5b8cff" : "var(--border-default)",
                  }}
                  onClick={() => {
                    blurActive();
                    onSelectRedaction?.(r.id);
                    if (span && onSeekSec) onSeekSec(span.outStart);
                  }}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {r.label || r.id}
                  </span>
                  <span style={{ fontSize: 11, color: "#9A9AA3", marginLeft: 8, flexShrink: 0 }}>
                    {r.style} · {isAuto ? "auto" : "manual"}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div style={{ fontSize: 12, color: "#9A9AA3" }}>
            No blurs yet. Click above or + Blur in the toolbar to mask part of the video.
          </div>
        )}
        {hiddenAutoRedactions.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
            <span style={label}>Hidden auto-detected</span>
            {hiddenAutoRedactions.map((r) => (
              <div
                key={r.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 12,
                  color: "#9A9AA3",
                }}
              >
                <span>{r.label || r.id}</span>
                <button
                  data-testid={`restore-redaction-${r.id}`}
                  style={{ ...button, padding: "4px 8px", fontSize: 11 }}
                  onClick={() => {
                    blurActive();
                    edits.restoreRedaction(r.id);
                  }}
                >
                  Restore
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
);

function formatProducerSuffix(
  producer: NonNullable<NonNullable<InspectorProps["runInfo"]>["production"]>["producer"] | null,
): string | null {
  if (!producer) return null;
  const models = producer.models.length > 0 ? ` (${producer.models.join(", ")})` : "";
  const cached = producer.cached ? " · reused from cache" : "";
  const at = producer.at ? ` · ${new Date(producer.at).toLocaleString()}` : "";
  return models + cached + at;
}

function formatUsageCostLine(
  totals: NonNullable<NonNullable<InspectorProps["runInfo"]>["usage"]>["totals"] | null,
): string | null {
  if (!totals || totals.equivalentUsd === null) return null;
  if (totals.allUnbilled) {
    return `~$${totals.equivalentUsd.toFixed(2)} of API-rate work, covered by the subscription`;
  }
  return totals.billedUsd !== null
    ? `~$${totals.billedUsd.toFixed(2)} charged at API rates`
    : `~$${totals.equivalentUsd.toFixed(2)} at API rates`;
}

function formatRunInfoView(
  runInfo: InspectorProps["runInfo"],
  producer: NonNullable<NonNullable<InspectorProps["runInfo"]>["production"]>["producer"] | null,
  totals: NonNullable<NonNullable<InspectorProps["runInfo"]>["usage"]>["totals"] | null,
  clip: NonNullable<NonNullable<InspectorProps["runInfo"]>["production"]>["clip"] | null,
  mmss: (sec: number) => string,
) {
  const totalsLine = totals
    ? `${totals.calls} LLM call${totals.calls === 1 ? "" : "s"} · ${totals.inputTokens.toLocaleString()} in / ${totals.outputTokens.toLocaleString()} out tokens${totals.anyEstimated ? " (partly estimated)" : ""}`
    : null;
  const srcDur = runInfo?.production?.sourceDuration;
  const clipLine = clip
    ? `clip: ${mmss(clip.startSec)}–${mmss(clip.endSec)}${srcDur ? ` of ${mmss(srcDur)}` : ""} (--clip ${clip.targetSec})`
    : null;
  return {
    producerSuffix: formatProducerSuffix(producer),
    totalsLine,
    costLine: formatUsageCostLine(totals),
    clipLine,
  };
}

const ProjectRunInfoSection: React.FC<{
  runInfo: InspectorProps["runInfo"];
  producer: NonNullable<NonNullable<InspectorProps["runInfo"]>["production"]>["producer"] | null;
  totals: NonNullable<NonNullable<InspectorProps["runInfo"]>["usage"]>["totals"] | null;
  clip: NonNullable<NonNullable<InspectorProps["runInfo"]>["production"]>["clip"] | null;
  mmss: (sec: number) => string;
}> = ({ runInfo, producer, totals, clip, mmss }) => {
  if (!producer && !totals) return null;
  const { producerSuffix, totalsLine, costLine, clipLine } = formatRunInfoView(
    runInfo,
    producer,
    totals,
    clip,
    mmss,
  );
  return (
    <div style={section} data-testid="run-info">
      <span style={label}>This video</span>
      {producer ? (
        <div style={{ fontSize: 12, color: "#C9C9D4" }}>
          planned by <span style={{ color: "#EDEDF2" }}>{producer.provider}</span>
          {producerSuffix}
        </div>
      ) : null}
      {totalsLine ? <div style={{ fontSize: 12, color: "#C9C9D4" }}>{totalsLine}</div> : null}
      {costLine ? <div style={{ fontSize: 12, color: "#C9C9D4" }}>{costLine}</div> : null}
      {clipLine ? <div style={{ fontSize: 12, color: "#C9C9D4" }}>{clipLine}</div> : null}
    </div>
  );
};

const InspectorToggleRow: React.FC<{
  labelText: string;
  switchTestId: string;
  inputTestId: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}> = ({ labelText, switchTestId, inputTestId, checked, disabled = false, onChange }) => (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "2px 0" }}>
    <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-primary)" }}>{labelText}</span>
    <label
      className="ossclip-switch"
      data-testid={switchTestId}
      style={disabled ? { opacity: 0.4, cursor: "not-allowed" } : { opacity: 1, cursor: "pointer" }}
    >
      <input
        type="checkbox"
        role="switch"
        {...({ switch: "" } as Record<string, string>)}
        data-testid={inputTestId}
        aria-checked={checked}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span
        className="ossclip-switch-track"
        style={{
          background: checked ? "var(--accent-select)" : "var(--bg-input)",
          borderColor: checked ? "var(--accent-select)" : "var(--border-default)",
        }}
      >
        <span
          className="ossclip-switch-thumb"
          style={{
            transform: checked ? "translateX(16px)" : "translateX(0px)",
            background: checked ? "#ffffff" : "var(--text-muted)",
          }}
        />
      </span>
    </label>
  </div>
);

const ProjectCaptionsSwitchNote: React.FC<{
  captionsHiddenByFlag: InspectorProps["captionsHiddenByFlag"];
  captionsHidden: boolean | undefined;
}> = ({ captionsHiddenByFlag, captionsHidden }) => {
  if (captionsHiddenByFlag === true) {
    return (
      <div data-testid="captions-flag-note" style={{ fontSize: 12, color: "#FFE14D", marginTop: 4 }}>
        This project was produced with --no-captions, which Render replays, so captions cannot be
        enabled here; re-run produce without the flag.
      </div>
    );
  }
  if (captionsHidden === true) {
    return (
      <div style={{ fontSize: 12, color: "#9A9AA3", marginTop: 4 }}>
        Hidden everywhere. The CTA keyword styling rides the caption track, so it is hidden too.
        Per-scene caption position/scale edits are kept.
      </div>
    );
  }
  return null;
};

const ProjectThemeTokensSection: React.FC<{
  theme: InspectorProps["edits"]["doc"]["theme"];
  resolvedTheme: InspectorProps["resolvedTheme"];
  patch: (key: string, v: string | number) => void;
}> = ({ theme, resolvedTheme, patch }) => (
  <>
    <div style={section}>
      <span style={label}>Theme</span>
      <div style={{ fontSize: 12, color: "#9A9AA3" }}>Nothing selected (global tokens).</div>
    </div>
    <div style={section}>
      <ThemeField id="accent" value={theme.accent ?? resolvedTheme.accent} isColor onCommit={(v) => patch("accent", v)} />
      <ThemeField id="fg" value={theme.fg ?? resolvedTheme.fg} isColor onCommit={(v) => patch("fg", v)} />
      <FontCombobox
        label="fontDisplay"
        testId="theme-fontDisplay"
        value={theme.fontDisplay ?? resolvedTheme.fontDisplay}
        onCommit={(stack) => patch("fontDisplay", stack)}
      />
    </div>
  </>
);

const ProjectCaptionsAndThemeSection: React.FC<{
  edits: InspectorProps["edits"];
  resolvedTheme: InspectorProps["resolvedTheme"];
  captionsHiddenByFlag: InspectorProps["captionsHiddenByFlag"];
  captionsEnabled: boolean;
  theme: InspectorProps["edits"]["doc"]["theme"];
  patch: (key: string, v: string | number) => void;
}> = ({ edits, resolvedTheme, captionsHiddenByFlag, captionsEnabled, theme, patch }) => {
  const locked = captionsHiddenByFlag === true;
  return (
    <>
      <div style={section} data-testid="captions-section">
        <span style={label}>Captions</span>
        <InspectorToggleRow
          labelText="Enable captions"
          switchTestId="captions-enable-switch"
          inputTestId="captions-visible-toggle"
          checked={captionsEnabled}
          disabled={locked}
          onChange={(checked) => edits.setCaptionsHidden(!checked)}
        />
        <ProjectCaptionsSwitchNote
          captionsHiddenByFlag={captionsHiddenByFlag}
          captionsHidden={edits.doc.captionsHidden}
        />
      </div>
      {captionsEnabled ? (
        <ProjectThemeTokensSection theme={theme} resolvedTheme={resolvedTheme} patch={patch} />
      ) : null}
    </>
  );
};

const mmss = (sec: number): string =>
  `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

function unpackRunInfo(runInfo: InspectorProps["runInfo"]) {
  return {
    totals: runInfo?.usage?.totals ?? null,
    producer: runInfo?.production?.producer ?? null,
    clip: runInfo?.production?.clip ?? null,
  };
}

const ProjectInspectorView: React.FC<{ props: InspectorProps }> = ({ props }) => {
  const {
    edits,
    resolvedTheme,
    runInfo,
    captionsHiddenByFlag,
    sfxEnabled = false,
    sfxLibrary = [],
    lutMenu = EMPTY_LUT_MENU,
    deletedScenes = [],
    sfxWordAtPlayhead = (): number | null => null,
    playheadSec,
    redactions = [],
    resolvedRedactions = [],
    redactionSelection = null,
    onSelectRedaction,
    autoRedactionIds,
    hiddenAutoRedactions = [],
    onAddBlur,
    onSeekSec,
  } = props;
  const theme = edits.doc.theme;
  const patch = (key: string, v: string | number) => edits.patchTheme({ [key]: v });
  const { totals, producer, clip } = unpackRunInfo(runInfo);
  const captionsEnabled = captionsHiddenByFlag !== true && edits.doc.captionsHidden !== true;
  return (
    <div>
      <ProjectCaptionsAndThemeSection
        edits={edits}
        resolvedTheme={resolvedTheme}
        captionsHiddenByFlag={captionsHiddenByFlag}
        captionsEnabled={captionsEnabled}
        theme={theme}
        patch={patch}
      />
      <ProjectColorGradeSection edits={edits} lutMenu={lutMenu} />
      <ProjectRedactionsSection
        edits={edits}
        redactions={redactions}
        resolvedRedactions={resolvedRedactions}
        redactionSelection={redactionSelection}
        onSelectRedaction={onSelectRedaction}
        autoRedactionIds={autoRedactionIds}
        hiddenAutoRedactions={hiddenAutoRedactions}
        onAddBlur={onAddBlur}
        onSeekSec={onSeekSec}
      />
      {sfxEnabled ? (
        // The palette lives on the no-selection panel beside the global
        // Captions switch, because "add a sound" is a decision about the whole
        // video rather than about the selected scene — and it is the one
        // surface `sfx.added` placements come from. Gated on the production
        // actually having a plan (the prop's own doc).
        <SfxAddSection edits={edits} library={sfxLibrary} wordAtPlayhead={sfxWordAtPlayhead} />
      ) : null}
      {props.onAddOverlayAtPlayhead ? <OverlayAddSection onAddAtPlayhead={props.onAddOverlayAtPlayhead} /> : null}
      <ProjectRunInfoSection runInfo={runInfo} producer={producer} totals={totals} clip={clip} mmss={mmss} />
      <div style={section}>
        {/* R21 §105 — the standard honesty line. It stays even on a no-LLM
            run: the cut and captions are machine-derived from ASR either way. */}
        <div data-testid="ai-disclaimer" style={{ fontSize: 12, color: "#9A9AA3" }}>
          AI can make mistakes. The cut, captions, and graphics are generated, so review them
          before publishing.
        </div>
      </div>
    </div>
  );
};

const OverlayInspectorView: React.FC<{
  overlayMarker: NonNullable<InspectorProps["overlayMarker"]>;
  props: InspectorProps;
}> = ({ overlayMarker: m, props }) => {
  const { edits, frame, overlayNoRoom = false, onOpenOverlayTray } = props;
  const fallback = overlayDefaultDurationSec(m.look);
  return (
    <div>
      <div style={section}>
        <span style={label}>Overlay</span>
        <div style={{ fontSize: 15, fontWeight: 700 }}>
          {m.name}
          {m.removed ? <span style={{ color: "#9A9AA3", fontWeight: 400 }}> (removed)</span> : null}
          {m.added ? <span style={{ color: "#9A9AA3", fontWeight: 400 }}> (added)</span> : null}
        </div>
        <div style={{ fontSize: 12, color: "#9A9AA3" }}>
          anchored to word {m.word} · drag the chip to retime
        </div>
      </div>
      <div style={section}>
        <div style={row}>
          <span style={label}>Image</span>
          <button
            type="button"
            data-testid="overlay-image"
            style={{ ...button, color: "#EDEDF2", borderColor: "#2A2A33", display: "flex", gap: 8, alignItems: "center" }}
            disabled={!onOpenOverlayTray}
            onClick={() => {
              blurActive();
              onOpenOverlayTray?.({ mode: "swap", id: m.id });
            }}
          >
            <img src={overlayMediaUrl(m.file)} alt="" width={56} height={28} style={{ height: 28, maxWidth: 56, width: "auto", objectFit: "contain" }} />
            Swap image...
          </button>
        </div>
        <div style={row}>
          <span style={label}>Look</span>
          <div style={{ display: "flex", gap: 12, fontSize: 13 }}>
            {(["overlay", "card"] as const).map((look) => (
              <label key={look} style={{ display: "flex", gap: 4, alignItems: "center", cursor: "pointer" }}>
                <input
                  type="radio"
                  name={`overlay-look-${m.id}`}
                  data-testid={`overlay-look-${look}`}
                  checked={m.look === look}
                  onChange={() => edits.patchOverlay(m.id, { look })}
                />
                {look}
              </label>
            ))}
          </div>
        </div>
        <div style={row}>
          <label style={label} htmlFor={`overlay-duration-${m.id}`}>
            duration{"  "}
            <span style={{ color: "#EDEDF2" }}>
              {m.durationSec !== undefined
                ? `${m.durationSec.toFixed(1)}s`
                : `default (${fallback.toFixed(1)}s)`}
            </span>
          </label>
          <input
            id={`overlay-duration-${m.id}`}
            type="range"
            data-testid="overlay-duration"
            min={0.5}
            max={6}
            step={0.1}
            value={m.durationSec ?? fallback}
            onChange={(e) => edits.patchOverlay(m.id, { durationSec: Number(e.target.value) }, true)}
          />
          <button
            type="button"
            data-testid="overlay-duration-default"
            style={button}
            disabled={m.durationSec === undefined}
            onClick={() => {
              blurActive();
              edits.resetOverlayDuration(m.id);
            }}
          >
            default
          </button>
        </div>
        <div style={{ ...row, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            data-testid="overlay-reset-position"
            style={button}
            disabled={!m.placedByHand}
            title="Back to the automatic spot above the captions"
            onClick={() => {
              blurActive();
              edits.resetOverlayRect(m.id);
            }}
          >
            Reset position
          </button>
          <span style={{ fontSize: 12, color: "#9A9AA3" }}>
            {m.placedByHand ? "placed by hand" : "drag it on the video to move or resize"}
          </span>
        </div>
        {overlayNoRoom && !m.placedByHand ? (
          <div data-testid="overlay-no-room" style={{ ...row, flexDirection: "row", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 12, color: "#E8B04B" }}>
              No room beside the captions here, so it won't render (and won't pop).
            </span>
            <button
              type="button"
              data-testid="overlay-place-by-hand"
              style={button}
              onClick={() => {
                blurActive();
                edits.patchOverlay(m.id, { rect: handPlacedStartRect(frame) });
              }}
            >
              Place by hand
            </button>
          </div>
        ) : null}
        <label style={{ ...row, flexDirection: "row", alignItems: "center", gap: 8, cursor: "pointer" }}>
          <input
            type="checkbox"
            data-testid="overlay-sound"
            checked={m.sound !== null}
            onChange={(e) => edits.patchOverlay(m.id, { sound: e.target.checked ? m.defaultSound : null })}
          />
          <span style={label}>sound{m.sound !== null ? ` (${m.sound})` : ""}</span>
        </label>
      </div>
      <div style={section}>
        {m.removed ? (
          <React.Fragment key="restore">
            <button
              type="button"
              data-testid="overlay-restore"
              style={{ ...button, color: "#EDEDF2", borderColor: "#2A2A33" }}
              onClick={() => {
                blurActive();
                edits.restoreOverlay(m.id);
              }}
            >
              Restore this overlay
            </button>
            <div style={{ fontSize: 12, color: "#9A9AA3", marginTop: 8 }}>
              Removed: it stays matched and out of the render.
            </div>
          </React.Fragment>
        ) : (
          <React.Fragment key="delete">
            <button
              type="button"
              data-testid="overlay-delete"
              style={button}
              onClick={() => {
                blurActive();
                edits.removeOverlay(m.id);
              }}
            >
              Delete this overlay
            </button>
            {m.added ? null : (
              <div style={{ fontSize: 12, color: "#9A9AA3", marginTop: 8 }}>
                It stays in the lane as a ghost you can restore.
              </div>
            )}
          </React.Fragment>
        )}
      </div>
    </div>
  );
};

export const Inspector: React.FC<InspectorProps> = (props) => {
  const { selectedRedaction = null, sfxMarker = null, overlayMarker = null, selection, cue } = props;
  if (selectedRedaction) {
    return <RedactionInspectorView selectedRedaction={selectedRedaction} props={props} />;
  }
  if (sfxMarker) {
    return <SfxInspectorView sfxMarker={sfxMarker} props={props} />;
  }
  if (overlayMarker) {
    return <OverlayInspectorView overlayMarker={overlayMarker} props={props} />;
  }
  if (selection?.elementId && cue) {
    return <ElementInspectorView selection={{ sceneId: selection.sceneId, elementId: selection.elementId }} cue={cue} props={props} />;
  }
  if (selection && cue) {
    return <SceneInspectorView selection={selection} cue={cue} props={props} />;
  }
  return <ProjectInspectorView props={props} />;
};
