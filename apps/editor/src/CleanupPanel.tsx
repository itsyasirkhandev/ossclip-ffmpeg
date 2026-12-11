import React from "react";
import { ModalShell } from "./ModalShell";
import type { Segment } from "@ossclip/core/browser";
import type { useEdits } from "./useEdits";
import {
  REMOVAL_REASON_COLOR,
  REMOVAL_REASON_LABEL,
  cleanupReasonSummaries,
} from "./cleanup";

export interface CleanupPanelProps {
  cutlist: readonly Segment[];
  edits: ReturnType<typeof useEdits>;
  onClose: () => void;
}

const CleanupReasonsSection: React.FC<{
  summaries: ReturnType<typeof cleanupReasonSummaries>;
  edits: ReturnType<typeof useEdits>;
}> = ({ summaries, edits }) => {
  if (summaries.length === 0) {
    return (
      <div data-testid="cleanup-empty" style={{ ...subtitleRest, marginTop: 16 }}>
        This run proposed no removals to review.
      </div>
    );
  }
  return (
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
            <span style={{ ...rowLabel, ...(enabled ? {} : { color: "var(--text-muted)" }) }}>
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
  );
};

const CleanupDismissedSection: React.FC<{
  dismissed: ReturnType<typeof useEdits>["doc"]["cleanup"]["dismissed"];
  onRestore: (srcIn: number, srcOut: number) => void;
}> = ({ dismissed, onRestore }) => {
  if (dismissed.length === 0) return null;
  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ ...subtitleRest, marginBottom: 6 }}>
        Dismissed markers treat the material as ordinary footage. Restore one to bring
        the proposal and its marker back.
      </div>
      {dismissed.map((d) => (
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
            onClick={() => onRestore(d.srcIn, d.srcOut)}
          >
            Restore proposal
          </button>
        </div>
      ))}
    </div>
  );
};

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
          classification wrong (&quot;not a retake&quot;).
        </>
      }
      testId="cleanup-modal"
      width={460}
    >
      <CleanupReasonsSection summaries={summaries} edits={edits} />
      {keptCount > 0 ? (
        <div data-testid="cleanup-kept-note" style={{ ...footNote, marginTop: 12 }}>
          {keptCount} individual removal{keptCount === 1 ? "" : "s"} kept via timeline markers.
        </div>
      ) : null}
      <CleanupDismissedSection
        dismissed={edits.doc.cleanup.dismissed}
        onRestore={edits.restoreDismissed}
      />
    </ModalShell>
  );
};

const subtitleRest: React.CSSProperties = {
  fontSize: 13,
  color: "var(--text-faint)",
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
  background: "var(--bg-input-deep)",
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
  fontVariantNumeric: "tabular-nums",
  color: "var(--text-primary)",
  flex: 1,
  minWidth: 0,
};

const declinedNote: React.CSSProperties = {
  fontSize: 11,
  color: "var(--accent-brand)",
  whiteSpace: "nowrap",
};

const footNote: React.CSSProperties = {
  fontSize: 12,
  color: "var(--text-muted)",
  lineHeight: 1.4,
};
