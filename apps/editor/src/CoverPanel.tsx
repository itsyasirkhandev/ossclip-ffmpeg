import React, { useEffect, useRef, useState } from "react";
import { COVER_MAX_WORDS, type Segment } from "@ossclip/core/browser";
import { ModalShell } from "./ModalShell";
import { fetchJsonResponse, formatErrorMessage } from "./editorApi";
import {
  atFieldOnFromToggle,
  coverRegenerateBody,
  coverUnavailableMessage,
  frameSourceNote,
  headlinePreview,
  parseAtSeconds,
  playheadAtSeconds,
  snappedPlayheadNote,
  sourceFrameOption,
  type CoverFrom,
  type CoverInfo,
  type CoverProvenanceView,
  type PlayheadReading,
} from "./coverPanelUtils";

export interface CoverPanelProps {
  onClose: () => void;
  playheadSec: () => PlayheadReading;
}

const CoverImagePreview: React.FC<{ previewUrl: string | null; imageUrl: string | null }> = ({
  previewUrl,
  imageUrl,
}) => {
  const src = previewUrl ?? imageUrl;
  return (
    <>
      <div style={imageBox}>
        {src ? (
          <img
            data-testid="cover-image"
            src={src}
            alt={previewUrl ? "Cover preview" : "Current cover"}
            style={imageStyle}
          />
        ) : (
          <div data-testid="cover-placeholder" style={placeholder}>
            No cover on disk yet — set a headline and hit Apply.
          </div>
        )}
      </div>
      {previewUrl ? (
        <div data-testid="cover-preview-badge" style={previewBadge}>
          Preview — not saved. The cover on disk is unchanged; Apply writes it for real.
        </div>
      ) : null}
    </>
  );
};

const CoverFromButton: React.FC<{
  value: CoverFrom;
  selected: boolean;
  disabled: boolean;
  dead: boolean;
  onClick: () => void;
}> = ({ value, selected, disabled, dead, onClick }) => (
  <button
    data-testid={`cover-from-${value}`}
    style={{
      ...ghostBtn,
      ...(selected ? selectedBtn : {}),
      ...(dead ? { opacity: 0.5, cursor: "default" } : {}),
    }}
    onClick={onClick}
    disabled={disabled}
    aria-pressed={selected}
  >
    {value === "final" ? "Finished video" : "Original take"}
  </button>
);

const CoverFrameSection: React.FC<{
  atRaw: string;
  from: CoverFrom;
  busy: boolean;
  clockNote: string | null;
  at: ReturnType<typeof parseAtSeconds>;
  sourceOption: ReturnType<typeof sourceFrameOption>;
  onAtRawChange: (v: string) => void;
  onUsePlayhead: () => void;
  onToggleFrom: (next: CoverFrom) => void;
}> = ({ atRaw, from, busy, clockNote, at, sourceOption, onAtRawChange, onUsePlayhead, onToggleFrom }) => (
  <div style={{ marginTop: 16 }}>
    <label htmlFor="cover-at-input" style={labelStyle}>
      Frame
    </label>
    <div style={rowStyle}>
      <button
        data-testid="cover-playhead-btn"
        style={ghostBtn}
        onClick={onUsePlayhead}
        disabled={busy}
      >
        Use current playhead
      </button>
      <input
        id="cover-at-input"
        data-testid="cover-at-input"
        type="text"
        inputMode="decimal"
        placeholder="seconds — blank keeps the current still"
        value={atRaw}
        onChange={(e) => onAtRawChange(e.target.value)}
        style={{ ...textInput, flex: 1 }}
      />
    </div>
    {at.ok ? null : (
      <div data-testid="cover-at-error" style={errorText}>
        {at.message}
      </div>
    )}
    {clockNote ? (
      <div data-testid="cover-clock-note" style={{ ...footNote, marginTop: 6 }}>
        {clockNote}
      </div>
    ) : null}
    <div style={{ ...rowStyle, marginTop: 10 }}>
      {(["final", "source"] as const).map((v) => {
        const dead = v === "source" && !sourceOption.enabled;
        return (
          <CoverFromButton
            key={v}
            value={v}
            selected={from === v}
            disabled={busy || dead}
            dead={dead}
            onClick={() => onToggleFrom(v)}
          />
        );
      })}
    </div>
    <div data-testid="cover-from-note" style={{ ...footNote, marginTop: 6 }}>
      {frameSourceNote(from)}
    </div>
    {sourceOption.note ? (
      <div data-testid="cover-from-disabled-note" style={{ ...footNote, marginTop: 4 }}>
        {sourceOption.note}
      </div>
    ) : null}
    <div style={{ ...footNote, marginTop: 4 }}>
      Leave the seconds blank and the cover re-uses the still it already has — no frame
      extraction at all, and this choice does not apply.
    </div>
  </div>
);

const CoverNotesAndError: React.FC<{ notes: string[]; applyError: string | null }> = ({
  notes,
  applyError,
}) => (
  <>
    {notes.length > 0 ? (
      <div data-testid="cover-notes" style={{ ...footNote, marginTop: 12 }}>
        {notes.map((n) => (
          <div key={n}>{n}</div>
        ))}
      </div>
    ) : null}
    {applyError ? (
      <div data-testid="cover-error" style={errorText}>
        {applyError}
      </div>
    ) : null}
  </>
);

const CoverHeadlineField: React.FC<{
  text: string;
  headline: ReturnType<typeof headlinePreview>;
  onTextChange: (v: string) => void;
}> = ({ text, headline, onTextChange }) => (
  <div style={{ marginTop: 16 }}>
    <label htmlFor="cover-text-input" style={labelStyle}>
      Headline — at most {COVER_MAX_WORDS} words (§35)
    </label>
    <input
      id="cover-text-input"
      data-testid="cover-text-input"
      type="text"
      value={text}
      onChange={(e) => onTextChange(e.target.value)}
      style={textInput}
    />
    {headline.trimmed ? (
      <div data-testid="cover-headline-preview" style={{ ...footNote, marginTop: 6 }}>
        Will render as: “{headline.preview}”
      </div>
    ) : null}
  </div>
);

const CoverFormBody: React.FC<{
  previewUrl: string | null;
  imageUrl: string | null;
  text: string;
  atRaw: string;
  from: CoverFrom;
  busy: boolean;
  clockNote: string | null;
  notes: string[];
  applyError: string | null;
  at: ReturnType<typeof parseAtSeconds>;
  headline: ReturnType<typeof headlinePreview>;
  sourceOption: ReturnType<typeof sourceFrameOption>;
  onTextChange: (v: string) => void;
  onAtRawChange: (v: string) => void;
  onUsePlayhead: () => void;
  onToggleFrom: (next: CoverFrom) => void;
}> = ({
  previewUrl,
  imageUrl,
  text,
  atRaw,
  from,
  busy,
  clockNote,
  notes,
  applyError,
  at,
  headline,
  sourceOption,
  onTextChange,
  onAtRawChange,
  onUsePlayhead,
  onToggleFrom,
}) => (
  <>
    <CoverImagePreview previewUrl={previewUrl} imageUrl={imageUrl} />
    <CoverHeadlineField text={text} headline={headline} onTextChange={onTextChange} />
    <CoverFrameSection
      atRaw={atRaw}
      from={from}
      busy={busy}
      clockNote={clockNote}
      at={at}
      sourceOption={sourceOption}
      onAtRawChange={onAtRawChange}
      onUsePlayhead={onUsePlayhead}
      onToggleFrom={onToggleFrom}
    />
    <CoverNotesAndError notes={notes} applyError={applyError} />
  </>
);

async function fetchCoverInfo(signal: AbortSignal): Promise<CoverInfo> {
  const res = await fetchJsonResponse<CoverInfo & { error?: string }>("/api/cover", { signal });
  if (!res.ok) throw new Error(res.body?.error ?? `GET /api/cover failed: ${res.status}`);
  return res.body;
}

async function postCoverJson<T extends { ok?: boolean; error?: string }>(
  url: string,
  body: ReturnType<typeof coverRegenerateBody>,
  action: string,
): Promise<{ body: T | null; error: string | null }> {
  const res = await fetchJsonResponse<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok || res.body?.ok !== true) {
    return { body: null, error: res.body?.error ?? `${action} failed: ${res.status}` };
  }
  return { body: res.body, error: null };
}

async function runCoverMutation<T extends { ok?: boolean; notes?: string[]; error?: string }>(
  url: string,
  body: ReturnType<typeof coverRegenerateBody>,
  action: string,
  setters: {
    setBusy: (b: boolean) => void;
    setApplyError: (e: string | null) => void;
    setNotes: (n: string[]) => void;
  },
  onSuccess: (resBody: T) => void,
): Promise<void> {
  setters.setBusy(true);
  setters.setApplyError(null);
  setters.setNotes([]);
  try {
    const res = await postCoverJson<T>(url, body, action);
    if (res.error || !res.body) {
      setters.setApplyError(res.error ?? `${action} failed`);
      return;
    }
    setters.setNotes(res.body.notes ?? []);
    onSuccess(res.body);
  } catch (err) {
    setters.setApplyError(formatErrorMessage(err));
  } finally {
    setters.setBusy(false);
  }
}

async function runCoverApply(
  body: ReturnType<typeof coverRegenerateBody>,
  setters: {
    setBusy: (b: boolean) => void;
    setApplyError: (e: string | null) => void;
    setNotes: (n: string[]) => void;
    setImageUrl: (u: string | null) => void;
    setPreviewUrl: (u: string | null) => void;
    setInfo: React.Dispatch<React.SetStateAction<CoverInfo | null>>;
    setText: (t: string) => void;
  },
): Promise<void> {
  await runCoverMutation<{
    ok?: boolean; provenance?: CoverProvenanceView; notes?: string[]; imageUrl?: string | null; error?: string;
  }>("/api/cover/regenerate", body, "regenerate", setters, (resBody) => {
    setters.setImageUrl(resBody.imageUrl ?? null);
    setters.setPreviewUrl(null);
    if (resBody.provenance) {
      const written = resBody.provenance;
      setters.setInfo((prev) => (prev ? { ...prev, provenance: written, status: "ready" } : prev));
      setters.setText(written.text);
    }
  });
}

async function runCoverPreview(
  body: ReturnType<typeof coverRegenerateBody>,
  setters: {
    setBusy: (b: boolean) => void;
    setApplyError: (e: string | null) => void;
    setNotes: (n: string[]) => void;
    setPreviewUrl: (u: string | null) => void;
  },
): Promise<void> {
  await runCoverMutation<{
    ok?: boolean; notes?: string[]; previewImageUrl?: string; error?: string;
  }>("/api/cover/preview", body, "preview", setters, (resBody) => {
    setters.setPreviewUrl(resBody.previewImageUrl ?? null);
  });
}

function useCoverActionState() {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [clockNote, setClockNote] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  return {
    imageUrl, setImageUrl, busy, setBusy, applyError, setApplyError,
    notes, setNotes, clockNote, setClockNote, previewUrl, setPreviewUrl,
  };
}

function useCoverPanelState(playheadSec: () => PlayheadReading) {
  const [info, setInfo] = useState<CoverInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [atRaw, setAtRaw] = useState("");
  const [from, setFrom] = useState<CoverFrom>("final");
  const cutlistRef = useRef<Segment[]>([]);
  const {
    imageUrl, setImageUrl, busy, setBusy, applyError, setApplyError,
    notes, setNotes, clockNote, setClockNote, previewUrl, setPreviewUrl,
  } = useCoverActionState();

  useEffect(() => {
    const controller = new AbortController();
    void fetchCoverInfo(controller.signal)
      .then((body) => {
        setInfo(body);
        setImageUrl(body.imageUrl);
        cutlistRef.current = body.cutlist ?? [];
        if (body.provenance) {
          setText(body.provenance.text);
          if (sourceFrameOption(body.provenance).enabled) setFrom(body.provenance.frame.source);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setLoadError(formatErrorMessage(err));
      });
    return () => controller.abort();
  }, [setImageUrl]);

  const at = parseAtSeconds(atRaw);
  const headline = headlinePreview(text);
  const sourceOption = sourceFrameOption(info?.provenance ?? null);

  const requestBody = () =>
    coverRegenerateBody({
      typed: text,
      persistedText: info?.provenance?.text ?? null,
      atSec: at.ok ? at.atSec : undefined,
      from,
    });

  const onApply = (): Promise<void> =>
    at.ok
      ? runCoverApply(requestBody(), { setBusy, setApplyError, setNotes, setImageUrl, setPreviewUrl, setInfo, setText })
      : Promise.resolve();

  const onPreview = (): Promise<void> =>
    at.ok
      ? runCoverPreview(requestBody(), { setBusy, setApplyError, setNotes, setPreviewUrl })
      : Promise.resolve();

  const onUsePlayhead = (): void => {
    const live = playheadSec();
    const r = playheadAtSeconds({
      playheadOutSec: live.sec,
      from,
      cutlist: cutlistRef.current,
    });
    setAtRaw(r.atSec.toFixed(2));
    setClockNote(
      live.snapped
        ? [snappedPlayheadNote(live.sec), r.note].filter((n) => n !== null).join(" ")
        : r.note,
    );
  };

  const onToggleFrom = (v: CoverFrom): void => {
    const rewrite = atFieldOnFromToggle({
      atRaw,
      prevFrom: from,
      nextFrom: v,
      cutlist: cutlistRef.current,
    });
    if (rewrite !== null) {
      setAtRaw(rewrite.atRaw);
      setClockNote(rewrite.note);
    }
    setFrom(v);
  };

  return {
    info,
    loadError,
    text,
    setText,
    atRaw,
    onAtRawChange: (v: string) => {
      setAtRaw(v);
      setClockNote(null);
    },
    from,
    imageUrl,
    busy,
    applyError,
    notes,
    clockNote,
    previewUrl,
    at,
    headline,
    sourceOption,
    onApply,
    onPreview,
    onUsePlayhead,
    onToggleFrom,
  };
}

const CoverPanelFooter: React.FC<{
  outPath: string | null | undefined;
  busy: boolean;
  disabled: boolean;
  onClose: () => void;
  onPreview: () => void;
  onApply: () => void;
}> = ({ outPath, busy, disabled, onClose, onPreview, onApply }) => {
  const disabledStyle = disabled ? { opacity: 0.6, cursor: "default" } : {};
  return (
    <div className="ossclip-modal-footer-between" style={{ gap: 12 }}>
      <div style={footNote}>
        {outPath ? `Writes ${outPath} — the video itself is untouched.` : "The video itself is untouched."}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button data-testid="cover-cancel-btn" style={ghostBtn} onClick={onClose}>
          Cancel
        </button>
        <button
          data-testid="cover-preview-btn"
          style={{ ...ghostBtn, ...disabledStyle }}
          onClick={onPreview}
          disabled={disabled}
        >
          Preview
        </button>
        <button
          data-testid="cover-apply-btn"
          style={{ ...confirmBtn, ...disabledStyle }}
          onClick={onApply}
          disabled={disabled}
        >
          {busy ? "Rebuilding…" : "Apply"}
        </button>
      </div>
    </div>
  );
};

export const CoverPanel: React.FC<CoverPanelProps> = ({ onClose, playheadSec }) => {
  const s = useCoverPanelState(playheadSec);
  const unavailable = s.info?.status === "unavailable";
  const canEdit = s.info !== null && !unavailable && !s.loadError;

  let body: React.ReactNode;
  if (s.loadError) {
    body = (
      <div data-testid="cover-load-error" style={errorText}>
        Couldn't load the cover state: {s.loadError}
      </div>
    );
  } else if (s.info === null) {
    body = <div style={subtitle}>Loading…</div>;
  } else if (unavailable) {
    body = (
      <div data-testid="cover-unavailable" style={{ ...subtitle, marginTop: 12 }}>
        {coverUnavailableMessage(s.info.reason)}
      </div>
    );
  } else {
    body = (
      <CoverFormBody
        previewUrl={s.previewUrl}
        imageUrl={s.imageUrl}
        text={s.text}
        atRaw={s.atRaw}
        from={s.from}
        busy={s.busy}
        clockNote={s.clockNote}
        notes={s.notes}
        applyError={s.applyError}
        at={s.at}
        headline={s.headline}
        sourceOption={s.sourceOption}
        onTextChange={s.setText}
        onAtRawChange={s.onAtRawChange}
        onUsePlayhead={s.onUsePlayhead}
        onToggleFrom={s.onToggleFrom}
      />
    );
  }

  return (
    <ModalShell
      onClose={onClose}
      title="Cover image"
      testId="cover-modal"
      width={560}
      footer={
        canEdit ? (
          <CoverPanelFooter
            outPath={s.info?.outPath}
            busy={s.busy}
            disabled={s.busy || !s.at.ok}
            onClose={onClose}
            onPreview={() => void s.onPreview()}
            onApply={() => void s.onApply()}
          />
        ) : null
      }
    >
      {body}
    </ModalShell>
  );
};

// Modal chrome matches ThumbnailPanel's — the editor's one dialog vocabulary.
const backdrop: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 40,
  background: "rgba(5,5,8,0.75)",
  backdropFilter: "blur(4px)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const panel: React.CSSProperties = {
  width: 560,
  maxWidth: "92vw",
  maxHeight: "90vh",
  overflowY: "auto",
  background: "#12121A",
  border: "1px solid #3A3A48",
  borderRadius: 10,
  padding: "24px 28px",
  boxShadow: "0 20px 40px rgba(0,0,0,0.6)",
  fontFamily:
    "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
};

const header: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
};

const title: React.CSSProperties = {
  fontSize: 18,
  fontWeight: 700,
  color: "#EDEDF2",
  letterSpacing: "-0.01em",
};

const closeBtn: React.CSSProperties = {
  background: "transparent",
  border: "none",
  color: "#8B8B9E",
  fontSize: 16,
  cursor: "pointer",
  padding: "4px 8px",
  borderRadius: 4,
};

const subtitle: React.CSSProperties = {
  fontSize: 13,
  color: "#8B8B9E",
  marginTop: 6,
  lineHeight: 1.4,
};

const imageBox: React.CSSProperties = {
  marginTop: 16,
  border: "1px solid #2C2C38",
  borderRadius: 6,
  background: "#09090D",
  // Tall, because a cover is the 9:16 output frame — but capped in height so
  // a portrait cover cannot push the controls off the dialog.
  maxHeight: 320,
  minHeight: 180,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
};

const imageStyle: React.CSSProperties = {
  maxWidth: "100%",
  maxHeight: 320,
  objectFit: "contain",
};

// Loud on purpose — amber, not the footnote grey: mistaking a preview for
// the saved cover is the exact confusion the badge exists to prevent.
const previewBadge: React.CSSProperties = {
  marginTop: 8,
  padding: "6px 10px",
  borderRadius: 6,
  border: "1px solid #8a6d1a",
  background: "rgba(255,196,0,0.08)",
  color: "#FFC400",
  fontSize: 12,
  fontWeight: 600,
  lineHeight: 1.4,
};

const placeholder: React.CSSProperties = {
  color: "#8B8B9E",
  fontSize: 13,
  padding: 16,
  textAlign: "center",
};

const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 12,
  fontWeight: 600,
  color: "#C9C9D4",
  marginBottom: 8,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};

const textInput: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  background: "#09090D",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  padding: "10px 14px",
  color: "#EDEDF2",
  fontSize: 13,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
};

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
};

const ghostBtn: React.CSSProperties = {
  background: "transparent",
  border: "1px solid #3A3A48",
  borderRadius: 6,
  color: "#C9C9D4",
  padding: "9px 12px",
  fontSize: 12,
  fontWeight: 600,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const selectedBtn: React.CSSProperties = {
  borderColor: "#5b8cff",
  color: "#EDEDF2",
};

const errorText: React.CSSProperties = {
  marginTop: 12,
  color: "#FF5C5C",
  fontSize: 13,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
  whiteSpace: "pre-wrap",
};

const footerRow: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 12,
  marginTop: 20,
};

const footNote: React.CSSProperties = {
  fontSize: 12,
  color: "#8B8B9E",
  lineHeight: 1.4,
  wordBreak: "break-all",
};

const confirmBtn: React.CSSProperties = {
  background: "var(--accent-success)",
  border: "none",
  borderRadius: 6,
  color: "var(--bg-app)",
  padding: "9px 20px",
  fontSize: 13,
  fontWeight: 700,
  cursor: "pointer",
  whiteSpace: "nowrap",
};
