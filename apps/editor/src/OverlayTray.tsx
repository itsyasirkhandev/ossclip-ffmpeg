import React, { useEffect, useMemo, useRef, useState } from "react";
import type { OverlayEntrySnapshot } from "@ossclip/core/browser";
import type { OverlayTrayRequest } from "./overlayLane";
import { ModalShell } from "./ModalShell";
import {
  addLibraryOverlay,
  fetchOverlayLibrary,
  fetchOverlayPreview,
  stageOverlayEntry,
  type NewOverlaySource,
} from "./overlayTrayApi";
import {
  TRAY_UPLOAD_MAX_BYTES,
  classifyPaste,
  filterLibrary,
  guessKind,
  libraryFileUrl,
  nameFromSource,
  parseAliases,
  previewCaption,
  type LibraryEntryMeta,
  type LibraryPreview,
} from "./overlayTrayModel";

export interface OverlayTrayProps {
  request: OverlayTrayRequest;
  onStaged: (entry: OverlayEntrySnapshot) => void;
  onClose: () => void;
  previewDelayMs?: number;
}

type PreviewState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; preview: LibraryPreview }
  | { status: "error"; error: string };

const OverlayTrayGrid: React.FC<{
  library: LibraryEntryMeta[] | null;
  shown: LibraryEntryMeta[];
  busy: boolean;
  onPick: (entryId: string) => void;
}> = ({ library, shown, busy, onPick }) => (
  <div data-testid="overlay-tray-grid" style={grid}>
    {library === null ? (
      <div style={muted}>Loading…</div>
    ) : shown.length === 0 ? (
      <div style={muted}>
        {library.length === 0 ? "The library is empty. Add one below." : "Nothing matches that name."}
      </div>
    ) : (
      shown.map((e) => (
        <button
          key={e.id}
          type="button"
          data-testid={`overlay-tray-item-${e.id}`}
          style={tile}
          disabled={busy}
          title={e.names.join(", ")}
          onClick={() => onPick(e.id)}
        >
          <img src={libraryFileUrl(e.id)} alt="" width={56} height={56} draggable={false} style={tileImg} />
          <span style={tileLabel}>{e.names[0] ?? e.id}</span>
        </button>
      ))
    )}
  </div>
);

const OverlayTrayPreviewBox: React.FC<{ preview: PreviewState }> = ({ preview }) => (
  <div data-testid="overlay-tray-preview" style={previewBox}>
    {preview.status === "ok" ? (
      <>
        <div style={checker}>
          <img
            data-testid="overlay-tray-preview-img"
            src={`data:${preview.preview.mimeType};base64,${preview.preview.data}`}
            alt="preview"
            width={preview.preview.width ?? 120}
            height={preview.preview.height ?? 120}
            draggable={false}
            style={previewImg}
          />
        </div>
        <div data-testid="overlay-tray-preview-caption" style={previewCaptionStyle}>
          {previewCaption(preview.preview)}
        </div>
      </>
    ) : preview.status === "error" ? (
      <div data-testid="overlay-tray-preview-error" role="alert" style={{ ...errorStyle, marginTop: 0 }}>
        {preview.error}
      </div>
    ) : (
      <div data-testid="overlay-tray-preview-loading" style={muted}>
        Checking the image…
      </div>
    )}
  </div>
);

const OverlayTrayNewForm: React.FC<{
  name: string;
  aliases: string;
  kind: "logo" | "image" | "gif";
  busy: boolean;
  canAdd: boolean;
  onNameChange: (v: string) => void;
  onAliasesChange: (v: string) => void;
  onKindChange: (v: "logo" | "image" | "gif") => void;
  onAdd: () => void;
}> = ({ name, aliases, kind, busy, canAdd, onNameChange, onAliasesChange, onKindChange, onAdd }) => (
  <div data-testid="overlay-tray-new" style={newForm}>
    <label style={fieldLabel}>
      Name
      <input
        data-testid="overlay-tray-name"
        type="text"
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onAdd();
        }}
        style={textInput}
      />
    </label>
    <label style={fieldLabel}>
      Aliases (comma-separated, optional)
      <input
        data-testid="overlay-tray-aliases"
        type="text"
        value={aliases}
        placeholder="e.g. GDE, Google Developer Expert"
        onChange={(e) => onAliasesChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onAdd();
        }}
        style={textInput}
      />
    </label>
    <label style={fieldLabel}>
      Kind
      <select
        data-testid="overlay-tray-kind"
        value={kind}
        onChange={(e) => onKindChange(e.target.value as "logo" | "image" | "gif")}
        style={textInput}
      >
        <option value="logo">logo</option>
        <option value="image">image</option>
        <option value="gif">gif</option>
      </select>
    </label>
    <button
      type="button"
      data-testid="overlay-tray-add"
      disabled={!canAdd || busy}
      onClick={onAdd}
      style={addButton}
    >
      {busy ? "Adding…" : "Add to library & place"}
    </button>
  </div>
);

function useOverlayLibraryData(setError: (err: string | null) => void) {
  const [library, setLibrary] = useState<LibraryEntryMeta[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetchOverlayLibrary()
      .then((entries) => {
        if (!cancelled) setLibrary(entries);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setLibrary([]);
        setError(`could not load the library: ${e instanceof Error ? e.message : String(e)}`);
      });
    return () => {
      cancelled = true;
    };
  }, [setError]);
  return { library, setLibrary };
}

function useOverlayPreview(
  given: NewOverlaySource | null,
  givenKey: string | null,
  isDrop: boolean,
  previewDelayMs: number,
): PreviewState {
  const [preview, setPreview] = useState<PreviewState>({ status: "idle" });
  const givenRef = useRef(given);
  useEffect(() => {
    givenRef.current = given;
  }, [given]);

  useEffect(() => {
    if (givenKey === null) {
      setPreview({ status: "idle" });
      return;
    }
    setPreview({ status: "loading" });
    let cancelled = false;
    const delay = isDrop ? 0 : previewDelayMs;
    const timer = setTimeout(() => {
      const current = givenRef.current;
      if (!current) return;
      void fetchOverlayPreview(current)
        .then((p) => {
          if (!cancelled) setPreview({ status: "ok", preview: p });
        })
        .catch((e: unknown) => {
          if (!cancelled) setPreview({ status: "error", error: e instanceof Error ? e.message : String(e) });
        });
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [givenKey, isDrop, previewDelayMs]);

  return preview;
}

const OverlayTrayPasteDrop: React.FC<{
  paste: string;
  pasteError: string | null;
  droppedFileName: string | null;
  dragOver: boolean;
  onPasteChange: (text: string) => void;
  onEnter: () => void;
  onDragOverChange: (over: boolean) => void;
  onDropFile: (file: File) => void;
}> = ({
  paste,
  pasteError,
  droppedFileName,
  dragOver,
  onPasteChange,
  onEnter,
  onDragOverChange,
  onDropFile,
}) => (
  <div style={{ marginTop: 18 }}>
    <label style={labelStyle} htmlFor="overlay-tray-paste">
      Add new: paste a URL or an absolute path, or drop a file
    </label>
    <input
      id="overlay-tray-paste"
      data-testid="overlay-tray-paste"
      type="text"
      placeholder="https://… or /Users/you/logo.png"
      value={paste}
      onChange={(e) => onPasteChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onEnter();
      }}
      style={{ ...textInput, width: "100%", boxSizing: "border-box" }}
    />
    {pasteError !== null ? (
      <div data-testid="overlay-tray-paste-hint" style={hint}>
        {pasteError}
      </div>
    ) : null}
    <div
      data-testid="overlay-tray-drop"
      style={{ ...dropZone, ...(dragOver ? { borderColor: "#00E5A3", color: "#EDEDF2" } : {}) }}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOverChange(true);
      }}
      onDragLeave={() => onDragOverChange(false)}
      onDrop={(e) => {
        e.preventDefault();
        onDragOverChange(false);
        const file = e.dataTransfer.files[0];
        if (file) onDropFile(file);
      }}
    >
      {droppedFileName ? `dropped: ${droppedFileName}` : "drop an image here (png, jpg, webp, svg, gif)"}
    </div>
  </div>
);

function readDroppedOverlayFile(
  file: File,
  onError: (msg: string) => void,
  onLoaded: (data: string) => void,
): void {
  if (file.size > TRAY_UPLOAD_MAX_BYTES) {
    onError(
      `file is ${(file.size / (1024 * 1024)).toFixed(1)} MB; the limit is ${(TRAY_UPLOAD_MAX_BYTES / (1024 * 1024)).toFixed(1)} MB`,
    );
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => onError("could not read the dropped file");
  reader.onload = () => {
    const url = String(reader.result);
    onLoaded(url.slice(url.indexOf(",") + 1));
  };
  reader.readAsDataURL(file);
}

function useOverlayTrayController({
  request,
  onStaged,
  onClose,
  previewDelayMs,
}: {
  request: OverlayTrayRequest;
  onStaged: (entry: OverlayEntrySnapshot) => void;
  onClose: () => void;
  previewDelayMs: number;
}) {
  const [query, setQuery] = useState("");
  const [paste, setPaste] = useState("");
  const [dropped, setDropped] = useState<{
    data: string;
    mimeType: string;
    fileName: string;
    seq: number;
  } | null>(null);
  const dropSeq = useRef(0);
  const presetName = request.mode === "add" ? request.name : undefined;
  const [name, setName] = useState(presetName ?? "");
  const nameTouchedRef = useRef(presetName !== undefined);
  const [aliases, setAliases] = useState("");
  const [kind, setKind] = useState<"logo" | "image" | "gif">("logo");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const { library, setLibrary } = useOverlayLibraryData(setError);
  const pasted = useMemo(() => classifyPaste(paste), [paste]);
  const given: NewOverlaySource | null = dropped
    ? { data: dropped.data, mimeType: dropped.mimeType }
    : pasted.ok
      ? pasted.source
      : null;
  const givenKey =
    dropped !== null ? `drop:${dropped.seq}` : pasted.ok ? `paste:${JSON.stringify(pasted.source)}` : null;
  const preview = useOverlayPreview(given, givenKey, dropped !== null, previewDelayMs);
  const source: NewOverlaySource | null =
    preview.status === "ok" ? { data: preview.preview.data, mimeType: preview.preview.mimeType } : null;
  const shown = useMemo(() => filterLibrary(library ?? [], query), [library, query]);

  const prefill = (hint: { name: string; mimeType?: string }) => {
    if (!nameTouchedRef.current) setName(nameFromSource(hint.name));
    setKind(guessKind(hint));
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const stageAndFinish = async (entryId: string) => {
    const entry = await stageOverlayEntry(entryId);
    if (!mounted.current) return;
    onStaged(entry);
  };

  const addNew = () => {
    if (source === null || busy) return;
    const trimmed = name.trim();
    if (trimmed === "") {
      setError("Give it a name (it is what the transcript is matched against)");
      return;
    }
    void run(async () => {
      const aliasList = parseAliases(aliases, trimmed);
      const entry = await addLibraryOverlay({
        name: trimmed,
        ...(aliasList.length > 0 ? { aliases: aliasList } : {}),
        kind,
        source,
      });
      setLibrary((l) => [...(l ?? []), entry]);
      await stageAndFinish(entry.id);
    });
  };

  const onDropFile = (file: File) => {
    readDroppedOverlayFile(file, setError, (data) => {
      setError(null);
      setPaste("");
      dropSeq.current += 1;
      setDropped({ data, mimeType: file.type, fileName: file.name, seq: dropSeq.current });
      prefill({ name: file.name, mimeType: file.type });
    });
  };

  const onPasteChange = (text: string) => {
    setPaste(text);
    setDropped(null);
    setError(null);
    if (classifyPaste(text).ok) prefill({ name: text });
  };

  const onNameChange = (v: string) => {
    setName(v);
    nameTouchedRef.current = true;
  };

  return {
    query,
    setQuery,
    library,
    shown,
    busy,
    paste,
    pasteError: pasted.ok === false ? pasted.error : null,
    droppedFileName: dropped?.fileName ?? null,
    dragOver,
    setDragOver,
    given,
    preview,
    canAdd: source !== null,
    name,
    aliases,
    setAliases,
    kind,
    setKind,
    error,
    onPick: (id: string) => void run(() => stageAndFinish(id)),
    onPasteChange,
    onDropFile,
    onNameChange,
    addNew,
  };
}

export const OverlayTray: React.FC<OverlayTrayProps> = ({
  request,
  onStaged,
  onClose,
  previewDelayMs = 400,
}) => {
  const c = useOverlayTrayController({ request, onStaged, onClose, previewDelayMs });
  return (
    <ModalShell
      testId="overlay-tray"
      closeTestId="overlay-tray-close"
      width={600}
      ariaLabel={request.mode === "add" ? "Add a logo or image" : "Swap image"}
      title={request.mode === "add" ? `Add a logo or image at word ${request.word}` : "Swap image"}
      onClose={onClose}
      panelStyle={trayPanelStyle}
    >
      <div
        role="presentation"
        onKeyDown={(e) => {
          if (!e.metaKey && !e.ctrlKey && e.key !== "Escape") e.stopPropagation();
        }}
      >
        <input
          data-testid="overlay-tray-search"
          type="text"
          aria-label="Search the library by name"
          placeholder="Search the library by name"
          value={c.query}
          onChange={(e) => c.setQuery(e.target.value)}
          style={{ ...textInput, marginTop: 10, width: "100%", boxSizing: "border-box" }}
        />

        <OverlayTrayGrid library={c.library} shown={c.shown} busy={c.busy} onPick={c.onPick} />

        <OverlayTrayPasteDrop
          paste={c.paste}
          pasteError={c.pasteError}
          droppedFileName={c.droppedFileName}
          dragOver={c.dragOver}
          onPasteChange={c.onPasteChange}
          onEnter={c.addNew}
          onDragOverChange={c.setDragOver}
          onDropFile={c.onDropFile}
        />

        {c.given !== null ? <OverlayTrayPreviewBox preview={c.preview} /> : null}

        {c.given !== null ? (
          <OverlayTrayNewForm
            name={c.name}
            aliases={c.aliases}
            kind={c.kind}
            busy={c.busy}
            canAdd={c.canAdd}
            onNameChange={c.onNameChange}
            onAliasesChange={c.setAliases}
            onKindChange={c.setKind}
            onAdd={c.addNew}
          />
        ) : null}

        {c.error !== null ? (
          <div data-testid="overlay-tray-error" role="alert" style={errorStyle}>
            {c.error}
          </div>
        ) : null}
      </div>
    </ModalShell>
  );
};
const trayPanelStyle: React.CSSProperties = {
  maxHeight: "86vh",
  overflowY: "auto",
};

const textInput: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  padding: "7px 10px",
  color: "#EDEDF2",
  fontSize: 13,
};

const grid: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))",
  gap: 8,
  marginTop: 12,
  maxHeight: 220,
  overflowY: "auto",
};

const tile: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  padding: 8,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 6,
  cursor: "pointer",
  color: "#EDEDF2",
};

const tileImg: React.CSSProperties = {
  width: 56,
  height: 56,
  objectFit: "contain",
};

const tileLabel: React.CSSProperties = {
  fontSize: 11,
  color: "#C5C5D2",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  maxWidth: "100%",
};

const muted: React.CSSProperties = {
  fontSize: 12,
  color: "#8B8B9E",
  padding: "8px 0",
};

const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 12,
  color: "#C5C5D2",
  marginBottom: 6,
};

const hint: React.CSSProperties = {
  fontSize: 11,
  color: "#F0B429",
  marginTop: 4,
};

const dropZone: React.CSSProperties = {
  marginTop: 8,
  border: "1px dashed #3A3A48",
  borderRadius: 6,
  padding: "12px 10px",
  textAlign: "center",
  fontSize: 12,
  color: "#8B8B9E",
};

const previewBox: React.CSSProperties = {
  marginTop: 12,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 6,
  padding: 10,
  background: "#16161F",
  border: "1px solid #2C2C38",
  borderRadius: 6,
};

const checker: React.CSSProperties = {
  width: "100%",
  maxHeight: 160,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 8,
  boxSizing: "border-box",
  borderRadius: 4,
  backgroundImage:
    "linear-gradient(45deg, #252532 25%, transparent 25%), linear-gradient(-45deg, #252532 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #252532 75%), linear-gradient(-45deg, transparent 75%, #252532 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
};

const previewImg: React.CSSProperties = {
  maxWidth: "100%",
  maxHeight: 140,
  width: "auto",
  height: "auto",
  objectFit: "contain",
};

const previewCaptionStyle: React.CSSProperties = {
  fontSize: 11,
  color: "#A5A5B6",
};

const newForm: React.CSSProperties = {
  marginTop: 12,
  display: "flex",
  flexDirection: "column",
  gap: 8,
};

const fieldLabel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 11,
  color: "#A5A5B6",
};

const addButton: React.CSSProperties = {
  marginTop: 4,
  background: "#00E5A3",
  color: "#0B0B10",
  border: "none",
  borderRadius: 6,
  padding: "8px 12px",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
};

const errorStyle: React.CSSProperties = {
  marginTop: 10,
  fontSize: 12,
  color: "#FF6B6B",
};
