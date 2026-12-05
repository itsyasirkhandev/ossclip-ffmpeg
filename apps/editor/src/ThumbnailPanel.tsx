import React, { useEffect, useRef, useState } from "react";
import { ModalShell } from "./ModalShell";
import { fetchJsonResponse } from "./editorApi";
import {
  OVERLAY_CHAR_CAP,
  parsePortraitDataUrl,
  portraitSourceLabel,
  unavailableMessage,
  type PortraitInfo,
  type ThumbnailInfo,
} from "./thumbnailPanelUtils";

export interface ThumbnailPanelProps {
  onClose: () => void;
}

const PortraitStrip: React.FC<{
  portrait: PortraitInfo;
  busy: boolean;
  fileInputRef: React.RefObject<HTMLInputElement>;
  onSwapFile: (file: File) => void;
  onUseDefault: () => void;
}> = ({ portrait, busy, fileInputRef, onSwapFile, onUseDefault }) => (
  <div data-testid="portrait-strip" style={portraitRow}>
    <img
      data-testid="portrait-preview"
      src={portrait.url}
      alt="Portrait reference"
      style={portraitImg}
    />
    <div style={{ flex: 1, minWidth: 0 }}>
      <div data-testid="portrait-source" style={portraitSourceStyle}>
        {portraitSourceLabel(portrait.source)}
      </div>
      <div style={footNote}>
        The swap applies to this project only and is used by future renders too.
      </div>
    </div>
    <button
      data-testid="portrait-swap-btn"
      style={swapBtn}
      onClick={() => fileInputRef.current?.click()}
      disabled={busy}
    >
      Swap face…
    </button>
    {portrait.source === "override" ? (
      <button
        data-testid="portrait-reset-btn"
        style={swapBtn}
        onClick={onUseDefault}
        disabled={busy}
      >
        Use default
      </button>
    ) : null}
    <input
      ref={fileInputRef}
      data-testid="portrait-file-input"
      aria-label="Choose portrait image"
      type="file"
      accept="image/png,image/jpeg,image/webp"
      style={{ display: "none" }}
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) onSwapFile(file);
      }}
    />
  </div>
);

const ThumbnailMediaPreview: React.FC<{
  imageUrl: string | null;
  portrait: PortraitInfo | null;
  busy: boolean;
  portraitError: string | null;
  fileInputRef: React.RefObject<HTMLInputElement>;
  onSwapFile: (file: File) => void;
  onUseDefault: () => void;
}> = ({ imageUrl, portrait, busy, portraitError, fileInputRef, onSwapFile, onUseDefault }) => (
  <>
    <div style={imageBox}>
      {imageUrl ? (
        <img
          data-testid="thumbnail-image"
          src={imageUrl}
          alt="Current AI thumbnail"
          style={imageStyle}
        />
      ) : (
        <div data-testid="thumbnail-placeholder" style={placeholder}>
          No thumbnail generated yet — edit the concept and hit Regenerate.
        </div>
      )}
    </div>
    {portrait ? (
      <PortraitStrip
        portrait={portrait}
        busy={busy}
        fileInputRef={fileInputRef}
        onSwapFile={onSwapFile}
        onUseDefault={onUseDefault}
      />
    ) : null}
    {portraitError ? (
      <div data-testid="portrait-error" style={errorText}>
        {portraitError}
      </div>
    ) : null}
  </>
);

const ThumbnailConceptForm: React.FC<{
  info: ThumbnailInfo;
  imageUrl: string | null;
  overlayText: string;
  scene: string;
  styleNotes: string;
  busy: boolean;
  portraitError: string | null;
  regenError: string | null;
  fileInputRef: React.RefObject<HTMLInputElement>;
  onOverlayText: (v: string) => void;
  onScene: (v: string) => void;
  onStyleNotes: (v: string) => void;
  onSwapFile: (file: File) => void;
  onUseDefault: () => void;
}> = (p) => (
  <>
    {p.info.status === "skipped" ? (
      <div data-testid="thumbnail-skipped-note" style={{ ...subtitle, marginTop: 8 }}>
        Thumbnail was skipped at the concept approval prompt — regenerating replaces that decision.
      </div>
    ) : null}
    <ThumbnailMediaPreview
      imageUrl={p.imageUrl}
      portrait={p.info.portrait ?? null}
      busy={p.busy}
      portraitError={p.portraitError}
      fileInputRef={p.fileInputRef}
      onSwapFile={p.onSwapFile}
      onUseDefault={p.onUseDefault}
    />
    <div style={{ marginTop: 16 }}>
      <label htmlFor="thumbnail-overlay-input" style={labelStyle}>
        Overlay text — the words ON the image ({OVERLAY_CHAR_CAP} chars, 4–9 words)
      </label>
      <input
        id="thumbnail-overlay-input"
        data-testid="thumbnail-overlay-input"
        type="text"
        maxLength={OVERLAY_CHAR_CAP}
        value={p.overlayText}
        onChange={(e) => p.onOverlayText(e.target.value)}
        style={textInput}
      />
    </div>
    <div style={{ marginTop: 12 }}>
      <label htmlFor="thumbnail-scene-input" style={labelStyle}>
        Scene — what the image shows
      </label>
      <textarea
        id="thumbnail-scene-input"
        data-testid="thumbnail-scene-input"
        value={p.scene}
        onChange={(e) => p.onScene(e.target.value)}
        rows={3}
        style={{ ...textInput, resize: "vertical" }}
      />
    </div>
    <div style={{ marginTop: 12 }}>
      <label htmlFor="thumbnail-style-input" style={labelStyle}>
        Style notes — palette, lighting, mood
      </label>
      <textarea
        id="thumbnail-style-input"
        data-testid="thumbnail-style-input"
        value={p.styleNotes}
        onChange={(e) => p.onStyleNotes(e.target.value)}
        rows={3}
        style={{ ...textInput, resize: "vertical" }}
      />
    </div>
    {p.regenError ? (
      <div data-testid="thumbnail-error" style={errorText}>
        {p.regenError}
      </div>
    ) : null}
  </>
);

async function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolvePromise, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolvePromise(String(reader.result));
    reader.onerror = () => reject(new Error("could not read the image file"));
    reader.readAsDataURL(file);
  });
}

async function postThumbnailRegenerate(concept: {
  scene: string;
  overlayText: string;
  styleNotes: string;
}): Promise<{ imageUrl: string | null; error: string | null }> {
  const res = await fetchJsonResponse<{ ok?: boolean; imageUrl?: string; error?: string }>(
    "/api/thumbnail/regenerate",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ concept }),
    },
  );
  if (!res.ok || res.body?.ok !== true) {
    return { imageUrl: null, error: res.body?.error ?? `regenerate failed: ${res.status}` };
  }
  return { imageUrl: res.body.imageUrl ?? null, error: null };
}

async function requestPortraitMutation(
  init: RequestInit,
  fallbackAction: string,
): Promise<{ portrait: PortraitInfo | null; error: string | null }> {
  const res = await fetchJsonResponse<{
    ok?: boolean;
    portrait?: PortraitInfo | null;
    error?: string;
  }>("/api/thumbnail/portrait", init);
  if (!res.ok || res.body?.ok !== true) {
    return { portrait: null, error: res.body?.error ?? `${fallbackAction} failed: ${res.status}` };
  }
  return { portrait: res.body.portrait ?? null, error: null };
}

async function uploadThumbnailPortrait(
  file: File,
): Promise<{ portrait: PortraitInfo | null; error: string | null }> {
  const dataUrl = await readFileAsDataUrl(file);
  const parsed = parsePortraitDataUrl(dataUrl);
  if (parsed === null) return { portrait: null, error: "could not read the image file" };
  return requestPortraitMutation(
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed),
    },
    "swap",
  );
}

async function resetThumbnailPortrait(): Promise<{
  portrait: PortraitInfo | null;
  error: string | null;
}> {
  return requestPortraitMutation({ method: "DELETE" }, "reset");
}

export const ThumbnailPanel: React.FC<ThumbnailPanelProps> = ({ onClose }) => {
  const [info, setInfo] = useState<ThumbnailInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [overlayText, setOverlayText] = useState("");
  const [scene, setScene] = useState("");
  const [styleNotes, setStyleNotes] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);
  const [portraitError, setPortraitError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetchJsonResponse<ThumbnailInfo & { error?: string }>("/api/thumbnail", {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(res.body?.error ?? `GET /api/thumbnail failed: ${res.status}`);
        const body = res.body;
        setInfo(body);
        setImageUrl(body.imageUrl);
        if (body.concept) {
          setOverlayText(body.concept.overlayText);
          setScene(body.concept.scene);
          setStyleNotes(body.concept.styleNotes);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => controller.abort();
  }, []);

  const onRegenerate = async (): Promise<void> => {
    setBusy(true);
    setRegenError(null);
    try {
      const result = await postThumbnailRegenerate({ scene, overlayText, styleNotes });
      if (result.error) setRegenError(result.error);
      else setImageUrl(result.imageUrl);
    } catch (err) {
      setRegenError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const applyPortrait = (portrait: PortraitInfo | null): void => {
    setInfo((prev) => (prev ? { ...prev, portrait } : prev));
  };

  const onSwapFile = async (file: File): Promise<void> => {
    setPortraitError(null);
    try {
      const result = await uploadThumbnailPortrait(file);
      if (result.error) setPortraitError(result.error);
      else applyPortrait(result.portrait);
    } catch (err) {
      setPortraitError(err instanceof Error ? err.message : String(err));
    }
  };

  const onUseDefault = async (): Promise<void> => {
    setPortraitError(null);
    try {
      const result = await resetThumbnailPortrait();
      if (result.error) setPortraitError(result.error);
      else applyPortrait(result.portrait);
    } catch (err) {
      setPortraitError(err instanceof Error ? err.message : String(err));
    }
  };

  const unavailable = info?.status === "unavailable";

  return (
    <ModalShell
      onClose={onClose}
      title="AI Thumbnail"
      testId="thumbnail-modal"
      width={560}
      footer={
        info !== null && !unavailable && !loadError ? (
          <div className="ossclip-modal-footer-between" style={{ gap: 12 }}>
            <div style={footNote}>
              Regenerating replaces the video's .thumbnail.png and saves this concept for future
              renders.
            </div>
            <button
              data-testid="thumbnail-regenerate-btn"
              style={{ ...confirmBtn, ...(busy ? { opacity: 0.6, cursor: "default" } : {}) }}
              onClick={() => void onRegenerate()}
              disabled={busy}
            >
              {busy ? "Generating…" : "Regenerate"}
            </button>
          </div>
        ) : null
      }
    >
      {loadError ? (
        <div data-testid="thumbnail-load-error" style={errorText}>
          Couldn't load the thumbnail state: {loadError}
        </div>
      ) : info === null ? (
        <div style={subtitle}>Loading…</div>
      ) : unavailable ? (
        <div data-testid="thumbnail-unavailable" style={{ ...subtitle, marginTop: 12 }}>
          {unavailableMessage(info.reason)}
        </div>
      ) : (
        <ThumbnailConceptForm
          info={info}
          imageUrl={imageUrl}
          overlayText={overlayText}
          scene={scene}
          styleNotes={styleNotes}
          busy={busy}
          portraitError={portraitError}
          regenError={regenError}
          fileInputRef={fileInputRef}
          onOverlayText={setOverlayText}
          onScene={setScene}
          onStyleNotes={setStyleNotes}
          onSwapFile={(f) => void onSwapFile(f)}
          onUseDefault={() => void onUseDefault()}
        />
      )}
    </ModalShell>
  );
};

// Modal chrome matches RenderModal's — the editor's one dialog vocabulary.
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
  // The 16:9 the image is generated at, held even for the placeholder so
  // the panel doesn't jump when the first image lands.
  aspectRatio: "16 / 9",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
};

const imageStyle: React.CSSProperties = {
  width: "100%",
  height: "100%",
  objectFit: "contain",
};

const placeholder: React.CSSProperties = {
  color: "#8B8B9E",
  fontSize: 13,
  padding: 16,
  textAlign: "center",
};

const portraitRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  marginTop: 12,
  padding: "10px 12px",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  background: "#09090D",
};

const portraitImg: React.CSSProperties = {
  width: 44,
  height: 44,
  borderRadius: 6,
  objectFit: "cover",
  flexShrink: 0,
  border: "1px solid #2C2C38",
};

const portraitSourceStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "#C9C9D4",
  marginBottom: 2,
};

const swapBtn: React.CSSProperties = {
  background: "transparent",
  border: "1px solid #3A3A48",
  borderRadius: 6,
  color: "#C9C9D4",
  padding: "7px 12px",
  fontSize: 12,
  fontWeight: 600,
  cursor: "pointer",
  whiteSpace: "nowrap",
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
