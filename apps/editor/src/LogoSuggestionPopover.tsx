import React, { useRef, useState } from "react";
import { onImeSafeEnter } from "./editorApi";
import type { OverlayEntrySnapshot } from "@ossclip/core/browser";
import { logoCandidateUrl, type SuggestionChip } from "./overlayLane";
import { addLibraryOverlay, stageOverlayEntry } from "./overlayTrayApi";
import { parseAliases } from "./overlayTrayModel";
import { formatMinSec } from "./publishPanelUtils";
import { useMountedRef, useNativeDialog } from "./useNativeDialog";

export interface LogoSuggestionPopoverProps {
  chip: SuggestionChip;
  anchor: { left: number; top: number };
  onPicked: (entry: OverlayEntrySnapshot) => void;
  onSkip: () => void;
  onPasteOwn: (name: string) => void;
  onClose: () => void;
}

const WIDTH = 300;

function formatSuggestionError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function submitSuggestionCandidate(args: {
  chipId: string;
  selected: number;
  name: string;
  aliases: string;
}): Promise<OverlayEntrySnapshot> {
  const aliasList = parseAliases(args.aliases, args.name);
  const entry = await addLibraryOverlay({
    name: args.name,
    ...(aliasList.length > 0 ? { aliases: aliasList } : {}),
    source: { candidate: { suggestion: args.chipId, n: args.selected } },
  });
  return stageOverlayEntry(entry.id);
}

const CandidateGrid: React.FC<{
  chip: SuggestionChip;
  selected: number;
  busy: boolean;
  onSelect: (n: number) => void;
}> = ({ chip, selected, busy, onSelect }) =>
  chip.candidateCount === 0 ? (
    <div data-testid="logo-suggestion-note" style={{ ...muted, marginTop: 10 }}>
      {chip.note ?? "no logo found"}
    </div>
  ) : (
    <div style={thumbs}>
      {Array.from({ length: chip.candidateCount }, (_, n) => (
        <button
          key={n}
          type="button"
          data-testid={`logo-candidate-${n}`}
          {...(n === selected ? { "data-selected": "true" } : {})}
          style={{ ...thumb, borderColor: n === selected ? "#00E5A3" : "#2C2C38" }}
          disabled={busy}
          onClick={() => onSelect(n)}
        >
          <img src={logoCandidateUrl(chip.id, n)} alt="" width={56} height={56} draggable={false} style={thumbImg} />
        </button>
      ))}
    </div>
  );

const SuggestionFormFields: React.FC<{
  name: string;
  aliases: string;
  onNameChange: (v: string) => void;
  onAliasesChange: (v: string) => void;
  onSubmit: () => void;
}> = ({ name, aliases, onNameChange, onAliasesChange, onSubmit }) => (
  <div style={form}>
    <label style={fieldLabel}>
      Name
      <input
        data-testid="logo-name"
        type="text"
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        onKeyDown={(e) => onImeSafeEnter(e, onSubmit)}
        style={textInput}
      />
    </label>
    <label style={fieldLabel}>
      Aliases (comma-separated, optional)
      <input
        data-testid="logo-aliases"
        type="text"
        value={aliases}
        onChange={(e) => onAliasesChange(e.target.value)}
        style={textInput}
      />
    </label>
  </div>
);

function useSuggestionSubmit(args: {
  chip: SuggestionChip;
  selected: number;
  name: string;
  aliases: string;
  onPicked: (entry: OverlayEntrySnapshot) => void;
}) {
  const { chip, selected, name, aliases, onPicked } = args;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useMountedRef();

  const runSubmit = async (trimmed: string) => {
    setBusy(true);
    setError(null);
    try {
      const staged = await submitSuggestionCandidate({
        chipId: chip.id,
        selected,
        name: trimmed,
        aliases,
      });
      if (mounted.current) onPicked(staged);
    } catch (e) {
      if (mounted.current) setError(formatSuggestionError(e));
    } finally {
      setBusy(false);
    }
  };

  const handleUse = async () => {
    if (busy || chip.candidateCount === 0) return;
    const trimmed = name.trim();
    if (trimmed === "") {
      setError("Give it a name (it is what the transcript is matched against)");
      return;
    }
    await runSubmit(trimmed);
  };
  return { busy, error, handleUse };
}

const PopoverActionsRow: React.FC<{
  hasCandidates: boolean;
  busy: boolean;
  onSkip: () => void;
  onPasteOwn: () => void;
  onUse: () => void;
}> = ({ hasCandidates, busy, onSkip, onPasteOwn, onUse }) => (
  <div style={actions}>
    <button type="button" data-testid="logo-skip" style={secondaryBtn} disabled={busy} onClick={onSkip}>
      Skip
    </button>
    <button type="button" data-testid="logo-paste-own" style={secondaryBtn} disabled={busy} onClick={onPasteOwn}>
      Paste my own
    </button>
    {hasCandidates ? (
      <button type="button" data-testid="logo-use" style={confirmBtn} disabled={busy} onClick={onUse}>
        {busy ? "Adding…" : "Use this"}
      </button>
    ) : null}
  </div>
);

export const LogoSuggestionPopover: React.FC<LogoSuggestionPopoverProps> = ({
  chip,
  anchor,
  onPicked,
  onSkip,
  onPasteOwn,
  onClose,
}) => {
  const [selected, setSelected] = useState(0);
  const [name, setName] = useState(chip.name);
  const [aliases, setAliases] = useState("");
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  useNativeDialog(dialogRef, onClose, true);
  const { busy, error, handleUse } = useSuggestionSubmit({ chip, selected, name, aliases, onPicked });

  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - WIDTH - 8));
  const bottom = Math.max(8, window.innerHeight - anchor.top + 6);

  return (
    <dialog
      ref={dialogRef}
      data-testid="logo-suggestion-popover"
      aria-label={`Logo for ${chip.name}`}
      {...({ closedby: "any" } as Record<string, string>)}
      style={{ ...panel, left, bottom }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          if (typeof dialogRef.current?.showModal !== "function") onClose();
          return;
        }
        if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
      }}
    >
      <div style={header}>
        <div style={title}>
          {chip.name} <span style={muted}>· {formatMinSec(chip.atSec)}</span>
        </div>
        <button type="button" data-testid="logo-suggestion-close" style={closeBtn} onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <CandidateGrid chip={chip} selected={selected} busy={busy} onSelect={setSelected} />
      {chip.candidateCount > 0 ? (
        <SuggestionFormFields
          name={name}
          aliases={aliases}
          onNameChange={setName}
          onAliasesChange={setAliases}
          onSubmit={() => void handleUse()}
        />
      ) : null}
      <PopoverActionsRow
        hasCandidates={chip.candidateCount > 0}
        busy={busy}
        onSkip={onSkip}
        onPasteOwn={() => onPasteOwn(name.trim() === "" ? chip.name : name.trim())}
        onUse={() => void handleUse()}
      />
      {error !== null ? (
        <div data-testid="logo-suggestion-error" role="alert" style={errorStyle}>
          {error}
        </div>
      ) : null}
    </dialog>
  );
};

const panel: React.CSSProperties = {
  position: "fixed",
  inset: "auto",
  margin: 0,
  width: WIDTH,
  boxSizing: "border-box",
  background: "#12121A",
  border: "1px solid #3A3A48",
  borderRadius: 8,
  padding: "12px 14px",
  boxShadow: "0 12px 30px rgba(0,0,0,0.6)",
  fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  color: "#EDEDF2",
};

const header: React.CSSProperties = { display: "flex", justifyContent: "space-between", alignItems: "center" };
const title: React.CSSProperties = { fontSize: 14, fontWeight: 700 };
const muted: React.CSSProperties = { fontSize: 12, fontWeight: 400, color: "#8B8B9E" };
const closeBtn: React.CSSProperties = { background: "transparent", border: "none", color: "#8B8B9E", fontSize: 14, cursor: "pointer", padding: "2px 6px" };
const thumbs: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginTop: 10 };
const thumb: React.CSSProperties = { background: "#1A1A24", border: "1px solid #2C2C38", borderRadius: 6, padding: 4, height: 56, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" };
const thumbImg: React.CSSProperties = { maxWidth: "100%", maxHeight: "100%", objectFit: "contain" };
const form: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6, marginTop: 10 };
const fieldLabel: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 3, fontSize: 11, color: "#A5A5B6" };
const textInput: React.CSSProperties = { background: "#1A1A24", border: "1px solid #2C2C38", borderRadius: 6, padding: "6px 8px", color: "#EDEDF2", fontSize: 12 };
const actions: React.CSSProperties = { display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 12, flexWrap: "wrap" };
const secondaryBtn: React.CSSProperties = { background: "#1A1A24", border: "1px solid #2C2C38", borderRadius: 6, color: "#C5C5D2", fontSize: 12, padding: "6px 9px", cursor: "pointer" };
const confirmBtn: React.CSSProperties = { background: "#00E5A3", border: "none", borderRadius: 6, color: "#0B0B10", fontSize: 12, fontWeight: 600, padding: "6px 10px", cursor: "pointer" };
const errorStyle: React.CSSProperties = { marginTop: 8, fontSize: 12, color: "#FF6B6B" };
