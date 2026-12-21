import React, { useEffect, useRef, useState } from "react";
import { ModalShell } from "./ModalShell";
import { fetchJsonResponse } from "./editorApi";
import {
  mediaPanelConfirmBtn as confirmBtn,
  mediaPanelErrorText as errorText,
  mediaPanelFootNote as footNote,
  mediaPanelLabel as labelStyle,
  mediaPanelSubtitle as subtitle,
  mediaPanelTextInput as textInput,
} from "./mediaPanelStyles";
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
          No thumbnail generated yet. Edit the concept and click Regenerate.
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
        Thumbnail was skipped at the concept approval prompt. Regenerating replaces that decision.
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
        Overlay text: words on the image ({OVERLAY_CHAR_CAP} chars, 4–9 words)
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
        Scene: what the image shows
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
        Style notes: palette, lighting, mood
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
    reader.addEventListener("load", () =>
      resolvePromise(typeof reader.result === "string" ? reader.result : ""),
    );
    reader.addEventListener("error", () => reject(new Error("could not read the image file")));
    reader.readAsDataURL(file);
  });
}

async function fetchThumbnailInfo(signal: AbortSignal): Promise<ThumbnailInfo> {
  const res = await fetchJsonResponse<ThumbnailInfo & { error?: string }>("/api/thumbnail", {
    signal,
  });
  if (!res.ok) throw new Error(res.body?.error ?? `GET /api/thumbnail failed: ${res.status}`);
  return res.body;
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
  if (parsed === null)
    return {
      portrait: null,
      error: "Unable to read that image. Choose a valid PNG or JPEG and try again.",
    };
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

function toErrMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function useThumbnailPanelState() {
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
        const body = await fetchThumbnailInfo(controller.signal);
        setInfo(body);
        setImageUrl(body.imageUrl);
        if (body.concept) {
          setOverlayText(body.concept.overlayText);
          setScene(body.concept.scene);
          setStyleNotes(body.concept.styleNotes);
        }
      } catch (err) {
        if (!controller.signal.aborted) setLoadError(toErrMessage(err));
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
      setRegenError(toErrMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const runPortraitUpdate = async (
    action: () => Promise<{ portrait: PortraitInfo | null; error: string | null }>,
  ): Promise<void> => {
    setPortraitError(null);
    try {
      const result = await action();
      if (result.error) setPortraitError(result.error);
      else setInfo((prev) => (prev ? { ...prev, portrait: result.portrait } : prev));
    } catch (err) {
      setPortraitError(toErrMessage(err));
    }
  };

  return {
    info,
    loadError,
    overlayText,
    setOverlayText,
    scene,
    setScene,
    styleNotes,
    setStyleNotes,
    imageUrl,
    busy,
    regenError,
    portraitError,
    fileInputRef,
    onRegenerate,
    onSwapFile: (file: File) => runPortraitUpdate(() => uploadThumbnailPortrait(file)),
    onUseDefault: () => runPortraitUpdate(resetThumbnailPortrait),
  };
}

const ThumbnailPanelFooter: React.FC<{ busy: boolean; onRegenerate: () => Promise<void> }> = ({
  busy,
  onRegenerate,
}) => (
  <div className="clipyk-modal-footer-between" style={{ gap: 12 }}>
    <div style={footNote}>
      Regenerating replaces the video&apos;s .thumbnail.png and saves this concept for future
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
);

const ThumbnailPanelBody: React.FC<{ state: ReturnType<typeof useThumbnailPanelState> }> = ({
  state,
}) => {
  if (state.loadError) {
    return (
      <div data-testid="thumbnail-load-error" style={errorText}>
        Couldn&apos;t load the thumbnail state: {state.loadError}
      </div>
    );
  }
  if (state.info === null) return <div style={subtitle}>Loading…</div>;
  if (state.info.status === "unavailable") {
    return (
      <div data-testid="thumbnail-unavailable" style={{ ...subtitle, marginTop: 12 }}>
        {unavailableMessage(state.info.reason)}
      </div>
    );
  }
  return (
    <ThumbnailConceptForm
      info={state.info}
      imageUrl={state.imageUrl}
      overlayText={state.overlayText}
      scene={state.scene}
      styleNotes={state.styleNotes}
      busy={state.busy}
      portraitError={state.portraitError}
      regenError={state.regenError}
      fileInputRef={state.fileInputRef}
      onOverlayText={state.setOverlayText}
      onScene={state.setScene}
      onStyleNotes={state.setStyleNotes}
      onSwapFile={(f) => void state.onSwapFile(f)}
      onUseDefault={() => void state.onUseDefault()}
    />
  );
};

export const ThumbnailPanel: React.FC<ThumbnailPanelProps> = ({ onClose }) => {
  const state = useThumbnailPanelState();
  const canEdit = state.info !== null && state.info.status !== "unavailable" && !state.loadError;

  return (
    <ModalShell
      onClose={onClose}
      title="AI Thumbnail"
      testId="thumbnail-modal"
      width={560}
      footer={
        canEdit ? (
          <ThumbnailPanelFooter busy={state.busy} onRegenerate={state.onRegenerate} />
        ) : null
      }
    >
      <ThumbnailPanelBody state={state} />
    </ModalShell>
  );
};

const imageBox: React.CSSProperties = {
  marginTop: 16,
  border: "1px solid #2C2C38",
  borderRadius: 6,
  background: "#09090D",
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
  outline: "1px solid oklch(1 0 0 / 0.1)",
  outlineOffset: -1,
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
  outline: "1px solid oklch(1 0 0 / 0.1)",
  outlineOffset: -1,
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
