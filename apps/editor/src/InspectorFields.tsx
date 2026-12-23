import React from "react";
import type { SfxLibrarySound } from "./sfxLane";
import { SfxManagerModal } from "./SfxManagerModal";
import type { useEdits } from "./useEdits";
import { button, label, numberInput, row, section, textInput } from "./inspectorTypes";
import {
  blurActive,
  computeScrubStep,
  numberFieldInputStyle,
  parseNumberFieldInput,
  previewSound,
  roundShown,
  soundOptions,
} from "./inspectorHelpers";

export const SfxAddSection: React.FC<{
  edits: ReturnType<typeof useEdits>;
  library: readonly SfxLibrarySound[];
  wordAtPlayhead: () => number | null;
}> = ({ edits, library, wordAtPlayhead }) => {
  const [soundId, setSoundId] = React.useState<string>("");
  const [refused, setRefused] = React.useState(false);
  const [managing, setManaging] = React.useState(false);
  const chosen = soundId || library[0]?.id || "";
  return (
    <div style={section} data-testid="sfx-add-section">
      <div
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
      >
        <span style={label}>Add a sound</span>
        <button
          type="button"
          data-testid="sfx-manage-btn"
          onClick={() => {
            blurActive();
            setManaging(true);
          }}
          style={{ ...button, width: "auto", padding: "2px 8px", fontSize: 11 }}
        >
          Manage SFX
        </button>
      </div>
      {library.length === 0 ? (
        <div style={{ fontSize: 12, color: "#9A9AA3" }}>
          No sounds installed. Drop a pack in ~/.clipyk/sfx.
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
              No transcript word under the playhead. A sound effect is anchored to a word, so park
              the playhead over speech and try again.
            </div>
          ) : null}
        </>
      )}
      {managing ? (
        <SfxManagerModal
          library={library}
          onClose={() => setManaging(false)}
          onChanged={(sounds) =>
            window.dispatchEvent(new CustomEvent("clipyk:sfx-library-changed", { detail: sounds }))
          }
        />
      ) : null}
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
export const OverlayAddSection: React.FC<{ onAddAtPlayhead: () => boolean }> = ({
  onAddAtPlayhead,
}) => {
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
          No transcript word under the playhead. Images anchor to a word, so park the playhead over
          speech and try again.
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
export const GradeSlider: React.FC<{
  id: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (v: number) => void;
}> = ({ id, value, min, max, step, onCommit }) => (
  <div style={row}>
    <span style={label}>
      {id}
      {"  "}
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

export const NumberField: React.FC<{
  id: string;
  value: number;
  onCommit: (v: number) => void;
  min?: number;
  max?: number;
  dragStep?: number;
  bare?: boolean;
}> = ({ id, value, onCommit, min, max, dragStep, bare }) => {
  const [draft, setDraft] = React.useState<string | null>(null);
  const [scrubbing, setScrubbing] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const drag = React.useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const lo = min ?? -Infinity;
  const hi = max ?? Infinity;
  const perPx = computeScrubStep(dragStep, min, max);
  const editing = draft !== null;

  const handlePointerDown = (e: React.PointerEvent<HTMLInputElement>) => {
    if (editing) return;
    e.preventDefault();
    drag.current = { x: e.clientX, v: Number.isFinite(value) ? value : 0, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    setScrubbing(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLInputElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) <= 2) return;
    d.moved = true;
    const next = Math.round(Math.min(hi, Math.max(lo, d.v + dx * perPx)) * 1000) / 1000;
    onCommit(next);
  };

  const handlePointerUp = () => {
    const wasDrag = drag.current?.moved === true;
    drag.current = null;
    setScrubbing(false);
    if (!wasDrag) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setDraft(e.target.value);
    const clamped = parseNumberFieldInput(e.target.value, lo, hi);
    if (clamped !== null) onCommit(clamped);
  };

  const input = (
    <input
      type="text"
      inputMode="decimal"
      ref={inputRef}
      aria-label={id}
      data-testid={`field-${id}`}
      style={numberFieldInputStyle(bare, editing, scrubbing)}
      value={draft ?? (Number.isFinite(value) ? roundShown(value) : "0")}
      onFocus={(e) => setDraft(e.target.value)}
      onBlur={() => setDraft(null)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        drag.current = null;
        setScrubbing(false);
      }}
      onChange={handleChange}
    />
  );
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
export const SliderField: React.FC<{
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
    <div
      style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}
    >
      <span style={label}>{labelText ?? id}</span>
      <span style={{ display: "inline-flex", alignItems: "baseline", gap: 0 }}>
        <NumberField
          bare
          id={id}
          value={value}
          min={min}
          max={max}
          dragStep={dragStep}
          onCommit={onCommit}
        />
        {unit ? (
          <span style={{ fontSize: 12, fontWeight: 600, color: "var(--accent-select)" }}>
            {unit}
          </span>
        ) : null}
      </span>
    </div>
    <input
      type="range"
      className="clipyk-range"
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
export const GlyphBackground: React.FC = () => (
  <FrameGlyph>
    <rect vectorEffect="non-scaling-stroke" x={2.25} y={3} width={11.5} height={10} rx={1.5} />
    <circle vectorEffect="non-scaling-stroke" cx={5.75} cy={6.5} r={1.1} />
    <path vectorEffect="non-scaling-stroke" d="M3 12l3-3 2.25 2.25L10.75 8l2.75 2.75" />
  </FrameGlyph>
);
export const GlyphPadding: React.FC = () => (
  <FrameGlyph>
    <rect
      vectorEffect="non-scaling-stroke"
      x={2.25}
      y={3}
      width={11.5}
      height={10}
      rx={1.5}
      strokeDasharray="2.4 2"
    />
    <rect vectorEffect="non-scaling-stroke" x={5.5} y={6} width={5} height={4} rx={0.8} />
  </FrameGlyph>
);
export const GlyphShadow: React.FC = () => (
  <FrameGlyph>
    <rect vectorEffect="non-scaling-stroke" x={2.5} y={2.5} width={7} height={7} rx={1.5} />
    <path vectorEffect="non-scaling-stroke" d="M13.5 7v4a2 2 0 0 1-2 2H7" />
  </FrameGlyph>
);
export const GlyphBorder: React.FC = () => (
  <FrameGlyph>
    <rect
      vectorEffect="non-scaling-stroke"
      x={2.25}
      y={3.25}
      width={11.5}
      height={9.5}
      rx={2.5}
      strokeWidth={1.8}
    />
    <rect vectorEffect="non-scaling-stroke" x={5} y={6} width={6} height={4} rx={1.2} />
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
export const FrameCard: React.FC<{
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
      border: "1px solid var(--border-input)",
      borderRadius: 12,
      padding: "12px 14px",
      display: "flex",
      flexDirection: "column",
      gap: 12,
    }}
  >
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <button
        type="button"
        className="clipyk-frame-card-toggle"
        data-testid={`${testId}-toggle`}
        aria-expanded={open}
        onClick={() => {
          blurActive();
          onToggle();
        }}
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          alignItems: "center",
          gap: 10,
          textAlign: "start",
        }}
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
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
            {title}
          </span>
          <span style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.35 }}>{hint}</span>
        </span>
        <span
          aria-hidden="true"
          style={{
            marginInlineStart: "auto",
            fontSize: 12,
            color: "var(--text-muted)",
            flexShrink: 0,
          }}
        >
          {open ? "▾" : "▸"}
        </span>
      </button>
      {onReset ? (
        <button
          type="button"
          className="clipyk-btn clipyk-btn-ghost"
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
    {open ? (
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>{children}</div>
    ) : null}
  </div>
);

export const ThemeField: React.FC<{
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
          style={{
            width: 28,
            height: 28,
            border: "1px solid #2A2A33",
            borderRadius: 6,
            padding: 0,
            background: "none",
          }}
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

export const InspectorToggleRow: React.FC<{
  labelText: string;
  switchTestId: string;
  inputTestId: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}> = ({ labelText, switchTestId, inputTestId, checked, disabled = false, onChange }) => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      padding: "2px 0",
    }}
  >
    <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-primary)" }}>{labelText}</span>
    <label
      className="clipyk-switch"
      data-testid={switchTestId}
      style={disabled ? { opacity: 0.4, cursor: "not-allowed" } : { opacity: 1, cursor: "pointer" }}
    >
      <input
        type="checkbox"
        role="switch"
        {...({ switch: "" } as Record<string, string>)}
        aria-label={labelText}
        data-testid={inputTestId}
        aria-checked={checked}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span
        aria-hidden="true"
        className="clipyk-switch-track"
        style={{
          background: checked ? "var(--accent-select)" : "var(--bg-input)",
          borderColor: checked ? "var(--accent-select)" : "var(--border-default)",
        }}
      >
        <span
          className="clipyk-switch-thumb"
          style={{
            transform: checked ? "translateX(16px)" : "translateX(0px)",
            background: checked ? "#ffffff" : "var(--text-muted)",
          }}
        />
      </span>
    </label>
  </div>
);
