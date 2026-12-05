import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { OverlayEntrySnapshot } from "@ossclip/core/browser";
import type { OverlayTrayRequest } from "./overlayLane";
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
  nameFromSource,
  parseAliases,
  type LibraryEntryMeta,
  type LibraryPreview,
} from "./overlayTrayModel";
import { useMountedRef } from "./useNativeDialog";

export type PreviewState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; preview: LibraryPreview }
  | { status: "error"; error: string };

interface DroppedFile {
  data: string;
  mimeType: string;
  fileName: string;
  seq: number;
}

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

function useOverlayTrayFormState(presetName: string | undefined) {
  const [paste, setPaste] = useState("");
  const [dropped, setDropped] = useState<DroppedFile | null>(null);
  const dropSeq = useRef(0);
  const [name, setName] = useState(presetName ?? "");
  const nameTouchedRef = useRef(presetName !== undefined);
  const [aliases, setAliases] = useState("");
  const [kind, setKind] = useState<"logo" | "image" | "gif">("logo");
  const [dragOver, setDragOver] = useState(false);

  const prefill = (hint: { name: string; mimeType?: string }) => {
    if (!nameTouchedRef.current) setName(nameFromSource(hint.name));
    setKind(guessKind(hint));
  };

  const onNameChange = (v: string) => {
    setName(v);
    nameTouchedRef.current = true;
  };

  const setDroppedFile = (file: File, data: string) => {
    setPaste("");
    dropSeq.current += 1;
    setDropped({ data, mimeType: file.type, fileName: file.name, seq: dropSeq.current });
    prefill({ name: file.name, mimeType: file.type });
  };

  return {
    paste,
    setPaste,
    dropped,
    setDropped,
    name,
    onNameChange,
    aliases,
    setAliases,
    kind,
    setKind,
    dragOver,
    setDragOver,
    prefill,
    setDroppedFile,
  };
}

function useOverlayTrayEscape(onClose: () => void): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);
}

function deriveTraySource(
  dropped: DroppedFile | null,
  pasted: ReturnType<typeof classifyPaste>,
): { given: NewOverlaySource | null; givenKey: string | null } {
  if (dropped !== null) {
    return { given: { data: dropped.data, mimeType: dropped.mimeType }, givenKey: `drop:${dropped.seq}` };
  }
  if (pasted.ok) {
    return { given: pasted.source, givenKey: `paste:${JSON.stringify(pasted.source)}` };
  }
  return { given: null, givenKey: null };
}

function useOverlayTrayActions(args: {
  source: NewOverlaySource | null;
  form: ReturnType<typeof useOverlayTrayFormState>;
  mounted: React.MutableRefObject<boolean>;
  onStaged: (entry: OverlayEntrySnapshot) => void;
  setLibrary: React.Dispatch<React.SetStateAction<LibraryEntryMeta[] | null>>;
  setError: (err: string | null) => void;
}) {
  const { source, form, mounted, onStaged, setLibrary, setError } = args;
  const [busy, setBusy] = useState(false);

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
    if (mounted.current) onStaged(entry);
  };

  const addNew = () => {
    if (source === null || busy) return;
    const trimmed = form.name.trim();
    if (trimmed === "") {
      setError("Give it a name (it is what the transcript is matched against)");
      return;
    }
    void run(async () => {
      const aliasList = parseAliases(form.aliases, trimmed);
      const entry = await addLibraryOverlay({
        name: trimmed,
        ...(aliasList.length > 0 ? { aliases: aliasList } : {}),
        kind: form.kind,
        source,
      });
      setLibrary((l) => [...(l ?? []), entry]);
      await stageAndFinish(entry.id);
    });
  };

  const onDropFile = (file: File) => {
    readDroppedOverlayFile(file, setError, (data) => {
      setError(null);
      form.setDroppedFile(file, data);
    });
  };

  const onPasteChange = (text: string) => {
    form.setPaste(text);
    form.setDropped(null);
    setError(null);
    if (classifyPaste(text).ok) form.prefill({ name: text });
  };

  return { busy, onPick: (id: string) => void run(() => stageAndFinish(id)), addNew, onDropFile, onPasteChange };
}

function useOverlayTrayDerived(
  form: ReturnType<typeof useOverlayTrayFormState>,
  library: LibraryEntryMeta[] | null,
  query: string,
  previewDelayMs: number,
) {
  const pasted = useMemo(() => classifyPaste(form.paste), [form.paste]);
  const { given, givenKey } = deriveTraySource(form.dropped, pasted);
  const preview = useOverlayPreview(given, givenKey, form.dropped !== null, previewDelayMs);
  const source: NewOverlaySource | null =
    preview.status === "ok" ? { data: preview.preview.data, mimeType: preview.preview.mimeType } : null;
  const shown = useMemo(() => filterLibrary(library ?? [], query), [library, query]);
  return { pasted, given, preview, source, shown };
}

export function useOverlayTrayController({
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
  const [error, setError] = useState<string | null>(null);
  const mounted = useMountedRef();
  const form = useOverlayTrayFormState(request.mode === "add" ? request.name : undefined);
  useOverlayTrayEscape(onClose);
  const { library, setLibrary } = useOverlayLibraryData(setError);
  const { pasted, given, preview, source, shown } = useOverlayTrayDerived(form, library, query, previewDelayMs);
  const actions = useOverlayTrayActions({ source, form, mounted, onStaged, setLibrary, setError });
  return {
    query, setQuery, library, shown,
    paste: form.paste,
    pasteError: pasted.ok === false ? pasted.error : null,
    droppedFileName: form.dropped?.fileName ?? null,
    dragOver: form.dragOver, setDragOver: form.setDragOver,
    given, preview, canAdd: source !== null,
    name: form.name, aliases: form.aliases, setAliases: form.setAliases,
    kind: form.kind, setKind: form.setKind, error,
    onNameChange: form.onNameChange,
    ...actions,
  };
}
