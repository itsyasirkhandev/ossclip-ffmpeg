import React from "react";
import { ModalShell } from "./ModalShell";
import type { Segment } from "@ossclip/core/browser";
import type { useEdits } from "./useEdits";
import {
  REMOVAL_REASON_COLOR,
  REMOVAL_REASON_LABEL,
  cleanupReasonSummaries,
} from "./cleanup";

/** Cleanup review panel: toggles proposed removal categories through useEdits. */

export interface CleanupPanelProps {
  /** Proposed cutlist from GET /api/cleanup so declined categories remain visible. */
  cutlist: readonly Segment[];
  edits: ReturnType<typeof useEdits>;
  onClose: () => void;
}

export const CleanupPanel: React.FC<CleanupPanelProps> = ({ cutlist, edits, onClose }) => {
  const summaries = cleanupReasonSummaries(cutlist);
  const keptCount = edits.doc.cleanup.kept.length;

  return (
    <ModalShell
      onClose={onClose}
      title="Cleanup"
      subtitle={
        <>
          What produce removed, by reason. Untick a category to keep it. The preview plays
          your choice immediately and the next render applies it. Click a marker above the
          timeline to keep an individual removal, or right-click it to mark the
          classification wrong ("not a retake").
        </>
      }
      testId="cleanup-modal"
      width={460}
    >
      {summaries.length === 0 ? (
        <div data-testid="cleanup-empty" style={{ ...subtitleRest, marginTop: 16 }}>
          This run proposed no removals to review.
        </div>
      ) : (
        <div style={{ marginTop: 16 }}>
          {summaries.map((s) => {
            const enabled = edits.doc.cleanup.reasons[s.reason] !== false;
            return (
              <label key={s.reason} data-testid={`cleanup-reason-${s.reason}`} style={row}>
                <input
                  type="checkbox"
                  data-testid={`cleanup-checkbox-${s.reason}`}
                  checked={enabled}
                  onChange={(e) => edits.setReasonEnabled(s.reason, e.target.checked)}
                />
                <span
                  aria-hidden="true"
                  style={{ ...swatch, background: REMOVAL_REASON_COLOR[s.reason] }}
                />
                <span style={{ ...rowLabel, ...(enabled ? {} : { color: "#8B8B9E" }) }}>
                  {REMOVAL_REASON_LABEL[s.reason]}: {s.count} removal{s.count === 1 ? "" : "s"}{" "}
                  · {s.seconds.toFixed(1)}s
                </span>
                {enabled ? null : (
                  <span data-testid={`cleanup-declined-${s.reason}`} style={declinedNote}>
                    kept (live in preview)
                  </span>
                )}
              </label>
            );
          })}
        </div>
      )}
      {keptCount > 0 ? (
        <div data-testid="cleanup-kept-note" style={{ ...footNote, marginTop: 12 }}>
          {keptCount} individual removal{keptCount === 1 ? "" : "s"} kept via timeline markers.
        </div>
      ) : null}
      {edits.doc.cleanup.dismissed.length > 0 ? (
        <div style={{ marginTop: 16 }}>
          <div style={{ ...subtitleRest, marginBottom: 6 }}>
            Dismissed markers treat the material as ordinary footage. Restore one to bring
            the proposal and its marker back.
          </div>
          {edits.doc.cleanup.dismissed.map((d) => (
            <div
              key={`${d.srcIn}-${d.srcOut}`}
              data-testid={`cleanup-dismissed-${d.srcIn}-${d.srcOut}`}
              style={dismissedRow}
            >
              <span style={rowLabel}>
                {d.srcIn.toFixed(1)}s – {d.srcOut.toFixed(1)}s ({(d.srcOut - d.srcIn).toFixed(1)}s)
              </span>
              <button
                type="button"
                className="ossclip-btn"
                data-testid={`cleanup-restore-dismissed-${d.srcIn}-${d.srcOut}`}
                style={restoreBtn}
                onClick={() => edits.restoreDismissed(d.srcIn, d.srcOut)}
              >
                Restore proposal
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </ModalShell>
  );
};

const subtitleRest: React.CSSProperties = {
  fontSize: 13,
  color: "#85858F",
  marginTop: 6,
  lineHeight: 1.4,
};

const restoreBtn: React.CSSProperties = {
  padding: "5px 10px",
  whiteSpace: "nowrap",
};

const row: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "8px 10px",
  border: "1px solid var(--border-input)",
  borderRadius: 6,
  background: "#09090D",
  marginBottom: 8,
  cursor: "pointer",
};

const dismissedRow: React.CSSProperties = {
  ...row,
  cursor: "default",
};

const swatch: React.CSSProperties = {
  width: 10,
  height: 10,
  borderRadius: 2,
  flexShrink: 0,
};

const rowLabel: React.CSSProperties = {
  fontSize: 13,
  color: "#EDEDF2",
  flex: 1,
  minWidth: 0,
};

const declinedNote: React.CSSProperties = {
  fontSize: 11,
  color: "#FFE14D",
  whiteSpace: "nowrap",
};

const footNote: React.CSSProperties = {
  fontSize: 12,
  color: "#8B8B9E",
  lineHeight: 1.4,
};
