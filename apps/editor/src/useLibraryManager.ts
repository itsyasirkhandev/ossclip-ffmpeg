import type React from "react";
import { useMemo, useState } from "react";
import { addLibraryOverlay, deleteLibraryOverlay, updateLibraryOverlay } from "./overlayTrayApi";
import { filterLibrary, parseAliases, type LibraryEntryMeta } from "./overlayTrayModel";
import { useMountedRef } from "./useNativeDialog";
import {
  createOverlaySourceHandlers,
  useOverlayLibraryData,
  useOverlayTrayDerived,
  useOverlayTrayFormState,
} from "./useOverlayTrayController";

export type LibraryManagerTab = "browse" | "add" | "iconify";
export type LibraryKindFilter = "all" | "logo" | "image" | "gif";

export interface EditDraft {
  id: string;
  format: LibraryEntryMeta["format"];
  name: string;
  aliases: string;
  kind: "logo" | "image" | "gif";
  look: "overlay" | "card";
  muted: boolean;
  /** undefined = keep existing, null = remove background, "#rrggbb" = set/update background */
  bg: string | null | undefined;
  /** undefined = keep existing, "#rrggbb" = apply monochrome tint */
  tint: string | undefined;
}

function draftFromEntry(entry: LibraryEntryMeta): EditDraft {
  return {
    id: entry.id,
    format: entry.format,
    name: entry.names[0] ?? entry.id,
    aliases: entry.names.slice(1).join(", "),
    kind: entry.kind,
    look: entry.look ?? "overlay",
    muted: entry.sound === null,
    bg: undefined,
    tint: undefined,
  };
}

function buildAddModel(
  form: ReturnType<typeof useOverlayTrayFormState>,
  derived: ReturnType<typeof useOverlayTrayDerived>,
  handlers: ReturnType<typeof createOverlaySourceHandlers>,
) {
  return {
    paste: form.paste,
    pasteError: derived.pasted.ok ? null : derived.pasted.error,
    droppedFileName: form.dropped?.fileName ?? null,
    selectedIconifyId: form.iconifyPick?.id ?? null,
    name: form.name,
    onNameChange: form.onNameChange,
    aliases: form.aliases,
    setAliases: form.setAliases,
    kind: form.kind,
    setKind: form.setKind,
    dragOver: form.dragOver,
    setDragOver: form.setDragOver,
    given: derived.given,
    preview: derived.preview,
    canSave: derived.source !== null,
    onPasteChange: handlers.onPasteChange,
    onUploadFile: handlers.onDropFile,
    onSelectIconify: handlers.onSelectIconify,
  };
}

function useManagerMutations(args: {
  setEntries: React.Dispatch<React.SetStateAction<LibraryEntryMeta[] | null>>;
  setError: (msg: string | null) => void;
  setEditing: (d: EditDraft | null) => void;
  setConfirmDeleteId: (id: string | null) => void;
  setTab: (t: LibraryManagerTab) => void;
  bumpImageVersion: () => void;
  onItemUpdated?: (entryId: string) => void;
}) {
  const {
    setEntries,
    setError,
    setEditing,
    setConfirmDeleteId,
    setTab,
    bumpImageVersion,
    onItemUpdated,
  } = args;
  const [busy, setBusy] = useState(false);
  const mounted = useMountedRef();

  const runWork = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    let errMsg: string | null = null;
    try {
      await work();
    } catch (e) {
      errMsg = e instanceof Error ? e.message : String(e);
    } finally {
      setBusy(false);
    }
    if (errMsg !== null && mounted.current) setError(errMsg);
  };

  const buildUpdateRequest = (draft: EditDraft, trimmed: string) => ({
    id: draft.id,
    name: trimmed,
    aliases: parseAliases(draft.aliases, trimmed),
    kind: draft.kind,
    look: draft.look === "card" ? ("card" as const) : null,
    sound: draft.muted ? null : undefined,
    ...(draft.format === "svg" && draft.bg !== undefined ? { bg: draft.bg } : {}),
    ...(draft.format === "svg" && draft.tint !== undefined ? { color: draft.tint } : {}),
  });

  const commitEdit = (draft: EditDraft) => {
    const trimmed = draft.name.trim();
    if (trimmed === "") {
      setError("Give it a name (it is what the transcript is matched against)");
      return;
    }
    const visualChanged = draft.bg !== undefined || draft.tint !== undefined;
    void runWork(async () => {
      const updated = await updateLibraryOverlay(buildUpdateRequest(draft, trimmed));
      if (!mounted.current) return;
      setEntries((prev) => (prev ?? []).map((e) => (e.id === updated.id ? updated : e)));
      if (visualChanged) bumpImageVersion();
      setEditing(null);
      onItemUpdated?.(updated.id);
    });
  };

  const commitDelete = (id: string, editingId: string | null) => {
    void runWork(async () => {
      await deleteLibraryOverlay(id);
      if (!mounted.current) return;
      setEntries((prev) => (prev ?? []).filter((e) => e.id !== id));
      setConfirmDeleteId(null);
      if (editingId === id) setEditing(null);
    });
  };

  const commitCreate = (
    name: string,
    aliases: string,
    kind: "logo" | "image" | "gif",
    source: { data: string; mimeType: string },
    onReset: () => void,
  ) => {
    const trimmed = name.trim();
    if (trimmed === "") {
      setError("Give it a name (it is what the transcript is matched against)");
      return;
    }
    void runWork(async () => {
      const aliasList = parseAliases(aliases, trimmed);
      const created = await addLibraryOverlay({
        name: trimmed,
        ...(aliasList.length > 0 ? { aliases: aliasList } : {}),
        kind,
        source,
      });
      if (!mounted.current) return;
      setEntries((prev) => {
        const list = prev ?? [];
        return list.some((e) => e.id === created.id)
          ? list.map((e) => (e.id === created.id ? created : e))
          : [...list, created];
      });
      onReset();
      onItemUpdated?.(created.id);
      setTab("browse");
    });
  };

  return { busy, commitEdit, commitDelete, commitCreate };
}

export function useLibraryManager(
  previewDelayMs: number,
  onItemUpdated?: (entryId: string) => void,
) {
  const [tab, setTab] = useState<LibraryManagerTab>("browse");
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<LibraryKindFilter>("all");
  const [editing, setEditing] = useState<EditDraft | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [imageVersion, setImageVersion] = useState(0);
  const bumpImageVersion = () => setImageVersion((v) => v + 1);

  const { library: entries, setLibrary: setEntries } = useOverlayLibraryData(setError);
  const form = useOverlayTrayFormState(undefined);
  const derived = useOverlayTrayDerived(form, entries, query, previewDelayMs);
  const mut = useManagerMutations({
    setEntries,
    setError,
    setEditing,
    setConfirmDeleteId,
    setTab,
    bumpImageVersion,
    onItemUpdated,
  });
  const handlers = createOverlaySourceHandlers(form, setError);

  const filtered = useMemo(() => {
    const byName = filterLibrary(entries ?? [], query);
    return kindFilter === "all" ? byName : byName.filter((e) => e.kind === kindFilter);
  }, [entries, query, kindFilter]);

  const startEdit = (entry: LibraryEntryMeta) => {
    setConfirmDeleteId(null);
    setError(null);
    setEditing(draftFromEntry(entry));
  };

  const saveNewItem = () => {
    if (mut.busy || derived.preview.status !== "ok") return;
    const source = {
      data: derived.preview.preview.data,
      mimeType: derived.preview.preview.mimeType,
    };
    mut.commitCreate(form.name, form.aliases, form.kind, source, form.reset);
  };

  return {
    tab,
    setTab,
    query,
    setQuery,
    kindFilter,
    setKindFilter,
    entries,
    filtered,
    editing,
    setEditing,
    confirmDeleteId,
    setConfirmDeleteId,
    busy: mut.busy,
    error,
    imageVersion,
    startEdit,
    saveEdit: () => {
      if (editing && !mut.busy) mut.commitEdit(editing);
    },
    confirmDelete: (id: string) => {
      if (!mut.busy) mut.commitDelete(id, editing?.id ?? null);
    },
    saveNewItem,
    add: buildAddModel(form, derived, handlers),
  };
}
