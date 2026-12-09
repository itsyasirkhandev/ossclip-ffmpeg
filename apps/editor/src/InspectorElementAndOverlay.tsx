import React from "react";
import { splitRootId, type SceneCue } from "@ossclip/core/browser";
import { overlayDefaultDurationSec, overlayMediaUrl, type OverlayMarker } from "./overlayLane";
import { buildArrayPatch, elementTextOf } from "./overlayUtils";
import {
  button,
  dangerButton,
  label,
  numberInput,
  pairGrid,
  row,
  section,
  textInput,
  type InspectorProps,
} from "./inspectorTypes";
import {
  blurActive,
  resolveChecklistItemState,
  resolveStrikethroughLine,
  type ChecklistItemState,
} from "./inspectorHelpers";
import { NumberField } from "./InspectorFields";

const ElementSelectSection: React.FC<{
  title: string;
  testId: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
}> = ({ title, testId, value, options, onChange }) => (
  <div style={section}>
    <div style={row}>
      <span style={label}>{title}</span>
      <select
        aria-label={title}
        data-testid={testId}
        style={numberInput}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  </div>
);

const STRIKETHROUGH_OPTIONS = [
  { value: "plain", label: "plain" },
  { value: "struck", label: "struck through" },
  { value: "cross", label: "✗ wrong" },
  { value: "check", label: "✓ right" },
] as const;

const CHECKLIST_STATE_OPTIONS = [
  { value: "check", label: "✓ check" },
  { value: "cross", label: "✗ cross" },
  { value: "pending", label: "○ pending" },
] as const;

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
    <ElementSelectSection
      title="Line style"
      testId="line-style"
      value={value}
      options={STRIKETHROUGH_OPTIONS}
      onChange={(v) => {
        const next = lines.slice() as Array<Record<string, unknown>>;
        next[idx] = {
          ...(next[idx] as Record<string, unknown>),
          struck: v === "struck",
          mark: v === "cross" || v === "check" ? v : "none",
        };
        edits.patchProps(sceneId, { lines: next });
      }}
    />
  );
};

const ChecklistItemStateSection: React.FC<{
  sceneId: string;
  elementId: string;
  cue: NonNullable<InspectorProps["cue"]>;
  edits: InspectorProps["edits"];
}> = ({ sceneId, elementId, cue, edits }) => {
  const info = resolveChecklistItemState(cue, elementId);
  if (!info) return null;
  const { items, idx, value } = info;
  return (
    <ElementSelectSection
      title="Status icon"
      testId="checklist-item-state"
      value={value}
      options={CHECKLIST_STATE_OPTIONS}
      onChange={(v) => {
        const next = items.slice() as Array<Record<string, unknown>>;
        next[idx] = {
          ...(next[idx] as Record<string, unknown>),
          state: v as ChecklistItemState,
        };
        edits.patchProps(sceneId, { items: next });
      }}
    />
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

export const ElementInspectorView: React.FC<{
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
        <ChecklistItemStateSection sceneId={selection.sceneId} elementId={elementId} cue={cue} edits={edits} />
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


const OverlayTimingSection: React.FC<{
  m: NonNullable<InspectorProps["overlayMarker"]>;
  edits: InspectorProps["edits"];
}> = ({ m, edits }) => {
  const fallback = overlayDefaultDurationSec(m.look);
  return (
    <>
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
            {m.durationSec !== undefined ? `${m.durationSec.toFixed(1)}s` : `default (${fallback.toFixed(1)}s)`}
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
    </>
  );
};

export const OverlayInspectorView: React.FC<{
  overlayMarker: NonNullable<InspectorProps["overlayMarker"]>;
  props: InspectorProps;
}> = ({ overlayMarker: m, props }) => {
  const { edits, frame, overlayNoRoom = false, onOpenOverlayTray } = props;
  const statusTag = m.removed ? " (removed)" : m.added ? " (added)" : "";
  return (
    <div>
      <header style={section}>
        <span style={label}>Overlay</span>
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
          {m.name}
          {statusTag ? <span style={{ color: "#9A9AA3", fontWeight: 400 }}>{statusTag}</span> : null}
        </h3>
        <p style={{ margin: 0, fontSize: 12, color: "#9A9AA3" }}>
          anchored to word {m.word} · drag the chip to retime
        </p>
      </header>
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
        <OverlayTimingSection m={m} edits={edits} />
        <div style={{ ...row, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            data-testid="overlay-reset-position"
            style={button}
            disabled={!m.placedByHand}
            onClick={() => {
              blurActive();
              edits.resetOverlayRect(m.id);
            }}
            title="Return this image to automatic placement above the captions"
          >
            Reset position
          </button>
          <span style={{ fontSize: 11, color: "#9A9AA3" }}>
            {m.placedByHand ? "drag or resize on the video" : "auto-placed · drag on the video to move"}
          </span>
        </div>
        {overlayNoRoom ? (
          <div data-testid="overlay-no-room" style={{ fontSize: 11, color: "#F0B429", lineHeight: 1.4 }}>
            Not shown: no room beside the captions ({frame.width}×{frame.height}). Switch to Card or drag on the video to show it.
          </div>
        ) : null}
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
          <input
            type="checkbox"
            data-testid="overlay-sound"
            checked={m.sound !== null}
            onChange={(e) => edits.patchOverlay(m.id, { sound: e.target.checked ? m.defaultSound : null })}
          />
          Pop sound
        </label>
        <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
          {m.removed ? (
            <button
              type="button"
              data-testid="overlay-restore"
              style={button}
              onClick={() => {
                blurActive();
                edits.restoreOverlay(m.id);
              }}
            >
              Restore overlay
            </button>
          ) : (
            <button
              type="button"
              data-testid="overlay-delete"
              style={button}
              onClick={() => {
                blurActive();
                edits.removeOverlay(m.id);
              }}
            >
              Remove overlay
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

