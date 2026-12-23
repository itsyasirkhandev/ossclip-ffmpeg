import React from "react";
import {
  PANEL_YOUTUBE_PRIVACIES,
  regenNotesSummary,
  youtubePrivacyNote,
  type PanelYoutubePrivacy,
} from "./publishPanelUtils";
import type { RegenResultEntry } from "./usePublishPanelState";
import {
  chipStyle,
  counterText,
  errorText,
  notesToggle,
  selectStyle,
  subtitle,
  textInput,
} from "./publishPanelStyles";

export const PublishYoutubePrivacyField: React.FC<{
  youtubePrivacy: PanelYoutubePrivacy;
  onYoutubePrivacy: (p: PanelYoutubePrivacy) => void;
}> = ({ youtubePrivacy, onYoutubePrivacy }) => {
  const privacyNote = youtubePrivacyNote(youtubePrivacy);
  return (
    <div style={{ marginTop: 8 }}>
      <label style={{ ...counterText, marginRight: 8 }} htmlFor="publish-youtube-privacy">
        Privacy
      </label>
      <select
        id="publish-youtube-privacy"
        data-testid="publish-youtube-privacy"
        value={youtubePrivacy}
        onChange={(e) => onYoutubePrivacy(e.target.value as PanelYoutubePrivacy)}
        style={selectStyle}
      >
        {PANEL_YOUTUBE_PRIVACIES.map((p) => (
          <option key={p} value={p}>
            {p === "private" ? "Private (default)" : p === "unlisted" ? "Unlisted" : "Public"}
          </option>
        ))}
      </select>
      {privacyNote !== null ? (
        <div data-testid="publish-youtube-privacy-note" style={{ ...subtitle, color: "#E5B300" }}>
          {privacyNote}
        </div>
      ) : null}
    </div>
  );
};

const PublishRegenNotes: React.FC<{
  network: string;
  notes: string[];
  isNotesOpen: boolean;
  onToggleNotes: () => void;
}> = ({ network, notes, isNotesOpen, onToggleNotes }) => {
  if (notes.length === 0) return null;
  return (
    <>
      <button
        type="button"
        data-testid={`publish-regen-notes-toggle-${network}`}
        aria-expanded={isNotesOpen}
        onClick={onToggleNotes}
        style={notesToggle}
      >
        {regenNotesSummary(notes.length)} {isNotesOpen ? "▾" : "▸"}
      </button>
      {isNotesOpen
        ? notes.map((note) => (
            <div
              key={note}
              data-testid={`publish-regen-note-${network}`}
              style={{ ...subtitle, marginTop: 2, color: "#E5B300" }}
            >
              {note}
            </div>
          ))
        : null}
    </>
  );
};

const PublishRegenFeedback: React.FC<{
  network: string;
  result: RegenResultEntry | undefined;
  isNotesOpen: boolean;
  onToggleNotes: () => void;
}> = ({ network, result, isNotesOpen, onToggleNotes }) => (
  <>
    {result?.error !== undefined ? (
      <div data-testid={`publish-regen-error-${network}`} style={errorText}>
        {result.error}
      </div>
    ) : null}
    {result?.usage !== undefined ? (
      <div data-testid={`publish-regen-usage-${network}`} style={{ ...subtitle, marginTop: 4 }}>
        {result.usage}
      </div>
    ) : null}
    <PublishRegenNotes
      network={network}
      notes={result?.notes ?? []}
      isNotesOpen={isNotesOpen}
      onToggleNotes={onToggleNotes}
    />
  </>
);

export const PublishRegenSection: React.FC<{
  network: string;
  regenId: string;
  regenInstruction: string;
  regenBusy: string | null;
  batchActive: boolean;
  result: RegenResultEntry | undefined;
  isNotesOpen: boolean;
  onInstructionChange: (v: string) => void;
  onRegenerate: () => void;
  onToggleNotes: () => void;
}> = ({
  network,
  regenId,
  regenInstruction,
  regenBusy,
  batchActive,
  result,
  isNotesOpen,
  onInstructionChange,
  onRegenerate,
  onToggleNotes,
}) => {
  const disabled = regenBusy !== null || batchActive || regenInstruction.trim().length === 0;
  return (
    <>
      <div style={{ marginTop: 6 }}>
        <label htmlFor={regenId} style={{ ...counterText, display: "block", marginBottom: 3 }}>
          Regenerate {network} caption
        </label>
        <div style={{ display: "flex", gap: 6 }}>
          <input
            id={regenId}
            data-testid={regenId}
            placeholder='Fix the caption, e.g. "the 50 teams figure was an example, not a fact"'
            value={regenInstruction}
            onChange={(e) => onInstructionChange(e.target.value)}
            style={{ ...textInput, flex: 1, padding: "6px 10px", fontSize: 12 }}
          />
          <button
            type="button"
            data-testid={`publish-regen-${network}`}
            disabled={disabled}
            onClick={onRegenerate}
            style={chipStyle}
          >
            {regenBusy === network ? "Regenerating…" : "Regenerate"}
          </button>
        </div>
      </div>
      <PublishRegenFeedback
        network={network}
        result={result}
        isNotesOpen={isNotesOpen}
        onToggleNotes={onToggleNotes}
      />
    </>
  );
};
