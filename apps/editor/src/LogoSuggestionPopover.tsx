import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OverlayEntrySnapshot } from "@ossclip/core/browser";
import { logoCandidateUrl, type SuggestionChip } from "./overlayLane";
import { addLibraryOverlay, stageOverlayEntry } from "./overlayTrayApi";
import { parseAliases } from "./overlayTrayModel";
import { formatMinSec } from "./publishPanelUtils";

export interface LogoSuggestionPopoverProps {
  chip: SuggestionChip;
  anchor: { left: number; top: number };
  onPicked: (entry: OverlayEntrySnapshot) => void;
  onSkip: () => void;
  onPasteOwn: (name: string) => void;
  onClose: () => void;
}

const WIDTH = 300;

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const unmountingRef = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    unmountingRef.current = false;
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
    return () => {
      unmountingRef.current = true;
      if (typeof dialog.close === "function" && dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleCancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    const handleClose = () => {
      if (!unmountingRef.current && !dialog.open) onClose();
    };
    dialog.addEventListener("cancel", handleCancel);
    dialog.addEventListener("close", handleClose);
    return () => {
      dialog.removeEventListener("cancel", handleCancel);
      dialog.removeEventListener("close", handleClose);
    };
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (typeof HTMLDialogElement !== "undefined" && "closedBy" in HTMLDialogElement.prototype) {
      return;
    }
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        pressedOutside = false;
        onClose();
      }
    };
    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, [onClose]);

  const handleUse = async () => {
    if (busy || chip.candidateCount === 0) return;
    const trimmed = name.trim();
    if (trimmed === "") {
      setError("Give it a name (it is what the transcript is matched against)");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const aliasList = parseAliases(aliases, trimmed);
      const entry = await addLibraryOverlay({
        name: trimmed,
        ...(aliasList.length > 0 ? { aliases: aliasList } : {}),
        source: { candidate: { suggestion: chip.id, n: selected } },
      });
      const staged = await stageOverlayEntry(entry.id);
      if (!mounted.current) return;
      onPicked(staged);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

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
        <button
          type="button"
          data-testid="logo-suggestion-close"
          style={closeBtn}
          onClick={onClose}
          aria-label="Close"
        >
          ✕
        </button>
      </div>

      {chip.candidateCount === 0 ? (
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
              onClick={() => setSelected(n)}
            >
              <img
                src={logoCandidateUrl(chip.id, n)}
                alt=""
                width={56}
                height={56}
                draggable={false}
                style={thumbImg}
              />
            </button>
          ))}
        </div>
      )}

      {chip.candidateCount === 0 ? null : (
        <div style={form}>
          <label style={fieldLabel}>
            Name
            <input
              data-testid="logo-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleUse();
              }}
              style={textInput}
            />
          </label>
          <label style={fieldLabel}>
            Aliases (comma-separated, optional)
            <input
              data-testid="logo-aliases"
              type="text"
              value={aliases}
              onChange={(e) => setAliases(e.target.value)}
              style={textInput}
            />
          </label>
        </div>
      )}

      <div style={actions}>
        <button type="button" data-testid="logo-skip" style={secondaryBtn} disabled={busy} onClick={onSkip}>
          Skip
        </button>
        <button
          type="button"
          data-testid="logo-paste-own"
          style={secondaryBtn}
          disabled={busy}
          onClick={() => onPasteOwn(name.trim() === "" ? chip.name : name.trim())}
        >
          Paste my own
        </button>
        {chip.candidateCount === 0 ? null : (
          <button
            type="button"
            data-testid="logo-use"
            style={confirmBtn}
            disabled={busy}
            onClick={() => void handleUse()}
          >
            {busy ? "Adding…" : "Use this"}
          </button>
        )}
      </div>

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

const closeBtn: React.CSSProperties = {
  background: "transparent",
  border: "none",
  color: "#8B8B9E",
  fontSize: 14,
  cursor: "pointer",
  padding: "2px 6px",
};

const thumbs: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginTop: 10 };

const thumb: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  padding: 4,
  height: 56,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
};

const thumbImg: React.CSSProperties = { maxWidth: "100%", maxHeight: "100%", objectFit: "contain" };

const form: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6, marginTop: 10 };

const fieldLabel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 3,
  fontSize: 11,
  color: "#A5A5B6",
};

const textInput: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  padding: "6px 8px",
  color: "#EDEDF2",
  fontSize: 12,
};

const actions: React.CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 6,
  marginTop: 12,
  flexWrap: "wrap",
};

const secondaryBtn: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  color: "#C5C5D2",
  fontSize: 12,
  padding: "6px 9px",
  cursor: "pointer",
};

const confirmBtn: React.CSSProperties = {
  background: "#00E5A3",
  border: "none",
  borderRadius: 6,
  color: "#0B0B10",
  fontSize: 12,
  fontWeight: 600,
  padding: "6px 10px",
  cursor: "pointer",
};

const errorStyle: React.CSSProperties = { marginTop: 8, fontSize: 12, color: "#FF6B6B" };
