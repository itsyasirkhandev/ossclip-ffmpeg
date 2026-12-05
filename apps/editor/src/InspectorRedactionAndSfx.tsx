import React from "react";
import {
  clampRedactionRect,
  REDACTION_STYLES,
  type Redaction,
  type RedactionStyle,
  type ResolvedRedaction,
} from "@ossclip/core/browser";
import type { SfxMarker } from "./sfxLane";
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
  prepareRedactionView,
  previewSound,
  soundOptions,
} from "./inspectorHelpers";
import { NumberField, SfxAddSection } from "./InspectorFields";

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

export const RedactionInspectorView: React.FC<{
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

export const SfxInspectorView: React.FC<{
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

