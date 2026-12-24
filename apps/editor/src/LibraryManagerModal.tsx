import React, { useRef } from "react";
import { onImeSafeEnter } from "./editorApi";
import { ModalShell } from "./ModalShell";
import { LibraryEditSvgColors } from "./LibraryEditSvgColors";
import { OverlayTrayIconify } from "./OverlayTrayIconify";
import {
  overlayModalPanelStyle as panelStyle,
  overlayTabBtnActiveStyle as tabBtnActive,
  overlayTabBtnStyle as tabBtn,
  overlayTabsRowStyle as tabsRow,
} from "./overlayTrayStyles";
import {
  OverlayTrayNewForm,
  OverlayTrayPasteDrop,
  OverlayTrayPreviewBox,
} from "./OverlayTrayParts";
import { libraryFileUrl, type LibraryEntryMeta } from "./overlayTrayModel";
import {
  useLibraryManager,
  type EditDraft,
  type LibraryKindFilter,
  type LibraryManagerTab,
} from "./useLibraryManager";

export interface LibraryManagerModalProps {
  onClose: () => void;
  previewDelayMs?: number;
  onItemUpdated?: (entryId: string) => void;
}

const ManagerTabs: React.FC<{
  tab: LibraryManagerTab;
  count: number;
  onChange: (t: LibraryManagerTab) => void;
}> = ({ tab, count, onChange }) => {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tabs = [
    { id: "browse", label: `Library (${count})` },
    { id: "add", label: "Add File / URL" },
    { id: "iconify", label: "Add from Iconify" },
  ] as const;

  const handleTabKeyDown = (e: React.KeyboardEvent, index: number) => {
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    e.preventDefault();
    const nextTab = tabs[nextIndex]!;
    onChange(nextTab.id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <div style={tabsRow} role="tablist" aria-label="Library manager sections">
      {tabs.map((t, index) => {
        const active = tab === t.id;
        return (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            data-testid={`library-manager-tab-${t.id}`}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => handleTabKeyDown(e, index)}
            style={active ? tabBtnActive : tabBtn}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
};

const EditEntryForm: React.FC<{
  draft: EditDraft;
  busy: boolean;
  onChange: (next: EditDraft) => void;
  onSave: () => void;
  onCancel: () => void;
}> = ({ draft, busy, onChange, onSave, onCancel }) => (
  <div data-testid="library-edit-form" style={editBox}>
    <div style={editHeader}>
      <span style={{ fontSize: 13, fontWeight: 600 }}>Edit details</span>
      <span style={{ fontSize: 11, color: "#8B8B9E" }}>{draft.id}</span>
    </div>
    <label style={fieldLabel}>
      Name
      <input
        data-testid="library-edit-name"
        type="text"
        value={draft.name}
        onChange={(e) => onChange({ ...draft, name: e.target.value })}
        onKeyDown={(e) => onImeSafeEnter(e, onSave)}
        style={textInput}
      />
    </label>
    <label style={fieldLabel}>
      Aliases (comma-separated, optional)
      <input
        data-testid="library-edit-aliases"
        type="text"
        value={draft.aliases}
        placeholder="e.g. GDE, Google Developer Expert"
        onChange={(e) => onChange({ ...draft, aliases: e.target.value })}
        style={textInput}
      />
    </label>
    <div style={inlineFields}>
      <label style={{ ...fieldLabel, flex: 1 }}>
        Kind
        <select
          data-testid="library-edit-kind"
          value={draft.kind}
          onChange={(e) => onChange({ ...draft, kind: e.target.value as "logo" | "image" | "gif" })}
          style={textInput}
        >
          <option value="logo">logo</option>
          <option value="image">image</option>
          <option value="gif">gif</option>
        </select>
      </label>
      <label style={{ ...fieldLabel, flex: 1 }}>
        Default look
        <select
          data-testid="library-edit-look"
          value={draft.look}
          onChange={(e) => onChange({ ...draft, look: e.target.value as "overlay" | "card" })}
          style={textInput}
        >
          <option value="overlay">overlay</option>
          <option value="card">card</option>
        </select>
      </label>
    </div>
    <label style={checkboxLabel}>
      <input
        data-testid="library-edit-muted"
        type="checkbox"
        checked={draft.muted}
        onChange={(e) => onChange({ ...draft, muted: e.target.checked })}
      />
      Mute pop sound by default
    </label>
    <LibraryEditSvgColors draft={draft} onChange={onChange} />
    <div style={actionRow}>
      <button
        type="button"
        data-testid="library-edit-cancel"
        style={secondaryBtn}
        disabled={busy}
        onClick={onCancel}
      >
        Cancel
      </button>
      <button
        type="button"
        data-testid="library-edit-save"
        style={primaryBtn}
        disabled={busy}
        onClick={onSave}
      >
        {busy ? "Saving…" : "Save changes"}
      </button>
    </div>
  </div>
);

const LibraryEntryRow: React.FC<{
  entry: LibraryEntryMeta;
  imageVersion: number;
  confirmingDelete: boolean;
  busy: boolean;
  onEdit: () => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}> = ({
  entry,
  imageVersion,
  confirmingDelete,
  busy,
  onEdit,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}) => (
  <div data-testid={`library-row-${entry.id}`} style={entryRow}>
    <div style={thumbWrap}>
      <img
        src={`${libraryFileUrl(entry.id)}&v=${imageVersion}`}
        alt=""
        width={40}
        height={40}
        draggable={false}
        style={rowImg}
      />
    </div>
    <div style={entryMeta}>
      <div style={entryTitleRow}>
        <span style={entryTitle}>{entry.names[0] ?? entry.id}</span>
        <span style={kindBadge}>{entry.kind}</span>
        <span style={formatBadge}>{entry.format}</span>
      </div>
      {entry.names.length > 1 ? (
        <div style={aliasText} title={entry.names.slice(1).join(", ")}>
          Aliases: {entry.names.slice(1).join(", ")}
        </div>
      ) : null}
    </div>
    <div style={rowActions}>
      {confirmingDelete ? (
        <>
          <button
            type="button"
            data-testid={`library-confirm-delete-${entry.id}`}
            style={dangerBtn}
            disabled={busy}
            onClick={onConfirmDelete}
          >
            Confirm remove
          </button>
          <button type="button" style={secondaryBtn} disabled={busy} onClick={onCancelDelete}>
            Cancel
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            data-testid={`library-edit-btn-${entry.id}`}
            style={secondaryBtn}
            disabled={busy}
            onClick={onEdit}
          >
            Edit
          </button>
          <button
            type="button"
            data-testid={`library-delete-btn-${entry.id}`}
            style={dangerGhostBtn}
            disabled={busy}
            onClick={onRequestDelete}
          >
            Remove
          </button>
        </>
      )}
    </div>
  </div>
);

const LibraryEntriesList: React.FC<{
  entries: LibraryEntryMeta[] | null;
  filtered: LibraryEntryMeta[];
  imageVersion: number;
  confirmDeleteId: string | null;
  busy: boolean;
  onStartEdit: (e: LibraryEntryMeta) => void;
  onSetConfirmDeleteId: (id: string | null) => void;
  onConfirmDelete: (id: string) => void;
}> = ({
  entries,
  filtered,
  imageVersion,
  confirmDeleteId,
  busy,
  onStartEdit,
  onSetConfirmDeleteId,
  onConfirmDelete,
}) => (
  <div data-testid="library-manager-list" style={listBox}>
    {entries === null ? (
      <div style={muted}>Loading…</div>
    ) : filtered.length === 0 ? (
      <div data-testid="library-manager-empty" style={muted}>
        {entries.length === 0
          ? "Your library is empty. Switch to Add File / URL or Add from Iconify."
          : "No library items match your filter."}
      </div>
    ) : (
      filtered.map((entry) => (
        <LibraryEntryRow
          key={entry.id}
          entry={entry}
          imageVersion={imageVersion}
          confirmingDelete={confirmDeleteId === entry.id}
          busy={busy}
          onEdit={() => onStartEdit(entry)}
          onRequestDelete={() => onSetConfirmDeleteId(entry.id)}
          onCancelDelete={() => onSetConfirmDeleteId(null)}
          onConfirmDelete={() => onConfirmDelete(entry.id)}
        />
      ))
    )}
  </div>
);

const BrowseLibraryView: React.FC<{
  query: string;
  onQueryChange: (q: string) => void;
  kindFilter: LibraryKindFilter;
  onKindFilterChange: (k: LibraryKindFilter) => void;
  entries: LibraryEntryMeta[] | null;
  filtered: LibraryEntryMeta[];
  imageVersion: number;
  editing: EditDraft | null;
  onEditingChange: (d: EditDraft | null) => void;
  confirmDeleteId: string | null;
  onSetConfirmDeleteId: (id: string | null) => void;
  busy: boolean;
  onStartEdit: (e: LibraryEntryMeta) => void;
  onSaveEdit: () => void;
  onConfirmDelete: (id: string) => void;
}> = ({
  query,
  onQueryChange,
  kindFilter,
  onKindFilterChange,
  entries,
  filtered,
  imageVersion,
  editing,
  onEditingChange,
  confirmDeleteId,
  onSetConfirmDeleteId,
  busy,
  onStartEdit,
  onSaveEdit,
  onConfirmDelete,
}) => (
  <div>
    <div style={filterBar}>
      <input
        data-testid="library-manager-search"
        type="text"
        aria-label="Search library items"
        placeholder="Search by name or alias"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        style={{ ...textInput, flex: 1 }}
      />
      <div style={filterPills} role="group" aria-label="Filter by kind">
        {(
          [
            { id: "all", label: "All" },
            { id: "logo", label: "Logos" },
            { id: "image", label: "Images" },
            { id: "gif", label: "GIFs" },
          ] as const
        ).map((k) => (
          <button
            key={k.id}
            type="button"
            data-testid={`library-filter-${k.id}`}
            aria-pressed={kindFilter === k.id}
            onClick={() => onKindFilterChange(k.id)}
            style={kindFilter === k.id ? pillBtnActive : pillBtn}
          >
            {k.label}
          </button>
        ))}
      </div>
    </div>
    {editing !== null ? (
      <EditEntryForm
        draft={editing}
        busy={busy}
        onChange={onEditingChange}
        onSave={onSaveEdit}
        onCancel={() => onEditingChange(null)}
      />
    ) : null}
    <LibraryEntriesList
      entries={entries}
      filtered={filtered}
      imageVersion={imageVersion}
      confirmDeleteId={confirmDeleteId}
      busy={busy}
      onStartEdit={onStartEdit}
      onSetConfirmDeleteId={onSetConfirmDeleteId}
      onConfirmDelete={onConfirmDelete}
    />
  </div>
);

export const LibraryManagerModal: React.FC<LibraryManagerModalProps> = ({
  onClose,
  previewDelayMs = 300,
  onItemUpdated,
}) => {
  const m = useLibraryManager(previewDelayMs, onItemUpdated);
  return (
    <ModalShell
      testId="library-manager"
      closeTestId="library-manager-close"
      width={700}
      title="Overlay library"
      onClose={onClose}
      panelStyle={panelStyle}
    >
      <div
        role="presentation"
        onKeyDown={(e) => {
          if (!e.metaKey && !e.ctrlKey && e.key !== "Escape") e.stopPropagation();
        }}
      >
        <ManagerTabs tab={m.tab} count={m.entries?.length ?? 0} onChange={m.setTab} />
        {m.tab === "browse" ? (
          <BrowseLibraryView
            query={m.query}
            onQueryChange={m.setQuery}
            kindFilter={m.kindFilter}
            onKindFilterChange={m.setKindFilter}
            entries={m.entries}
            filtered={m.filtered}
            imageVersion={m.imageVersion}
            editing={m.editing}
            onEditingChange={m.setEditing}
            confirmDeleteId={m.confirmDeleteId}
            onSetConfirmDeleteId={m.setConfirmDeleteId}
            busy={m.busy}
            onStartEdit={m.startEdit}
            onSaveEdit={m.saveEdit}
            onConfirmDelete={m.confirmDelete}
          />
        ) : m.tab === "add" ? (
          <OverlayTrayPasteDrop
            paste={m.add.paste}
            pasteError={m.add.pasteError}
            droppedFileName={m.add.droppedFileName}
            dragOver={m.add.dragOver}
            showFilePicker
            testIdPrefix="library-add"
            onPasteChange={m.add.onPasteChange}
            onEnter={m.saveNewItem}
            onDragOverChange={m.add.setDragOver}
            onDropFile={m.add.onUploadFile}
          />
        ) : (
          <OverlayTrayIconify
            selectedId={m.add.selectedIconifyId}
            busy={m.busy}
            searchDelayMs={previewDelayMs}
            onSelectIcon={m.add.onSelectIconify}
          />
        )}
        {m.tab !== "browse" && m.add.given !== null ? (
          <>
            <OverlayTrayPreviewBox preview={m.add.preview} testId="library-add-preview" />
            <OverlayTrayNewForm
              name={m.add.name}
              aliases={m.add.aliases}
              kind={m.add.kind}
              busy={m.busy}
              canAdd={m.add.canSave}
              submitLabel="Save to library"
              busyLabel="Saving…"
              testIdPrefix="library-add"
              onNameChange={m.add.onNameChange}
              onAliasesChange={m.add.setAliases}
              onKindChange={m.add.setKind}
              onAdd={m.saveNewItem}
            />
          </>
        ) : null}
        {m.error !== null ? (
          <div data-testid="library-manager-error" role="alert" style={errorStyle}>
            {m.error}
          </div>
        ) : null}
      </div>
    </ModalShell>
  );
};

const filterBar: React.CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "center",
  flexWrap: "wrap",
  marginTop: 12,
};
const filterPills: React.CSSProperties = { display: "flex", gap: 4 };
const pillBtn: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid var(--border-input)",
  borderRadius: 5,
  color: "#A5A5B6",
  fontSize: 11,
  padding: "5px 8px",
  cursor: "pointer",
};
const pillBtnActive: React.CSSProperties = {
  ...pillBtn,
  border: "1px solid #00E5A3",
  color: "#EDEDF2",
};
const listBox: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  marginTop: 12,
  maxHeight: 360,
  overflowY: "auto",
  overscrollBehavior: "contain",
};
const entryRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  background: "#16161F",
  border: "1px solid var(--border-input)",
  borderRadius: 6,
  padding: "8px 10px",
};
const thumbWrap: React.CSSProperties = {
  width: 44,
  height: 44,
  borderRadius: 4,
  background: "#1A1A24",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
};
const rowImg: React.CSSProperties = { width: 40, height: 40, objectFit: "contain" };
const entryMeta: React.CSSProperties = { flex: 1, minWidth: 0 };
const entryTitleRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexWrap: "wrap",
};
const entryTitle: React.CSSProperties = { fontSize: 13, fontWeight: 600, color: "#EDEDF2" };
const kindBadge: React.CSSProperties = {
  fontSize: 10,
  padding: "1px 6px",
  borderRadius: 4,
  background: "#232333",
  color: "#00E5A3",
  textTransform: "uppercase",
};
const formatBadge: React.CSSProperties = {
  fontSize: 10,
  padding: "1px 5px",
  borderRadius: 4,
  background: "#1E1E2A",
  color: "#8B8B9E",
  textTransform: "uppercase",
};
const aliasText: React.CSSProperties = {
  fontSize: 11,
  color: "#8B8B9E",
  marginTop: 2,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const rowActions: React.CSSProperties = { display: "flex", gap: 6, flexShrink: 0 };
const editBox: React.CSSProperties = {
  marginTop: 12,
  padding: 12,
  background: "#16161F",
  border: "1px solid #3A3A48",
  borderRadius: 6,
  display: "flex",
  flexDirection: "column",
  gap: 8,
};
const editHeader: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
};
const inlineFields: React.CSSProperties = { display: "flex", gap: 8 };
const checkboxLabel: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  fontSize: 12,
  color: "#C5C5D2",
  cursor: "pointer",
};
const actionRow: React.CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 6,
  marginTop: 4,
};
const textInput: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid var(--border-input)",
  borderRadius: 6,
  padding: "7px 10px",
  color: "#EDEDF2",
  fontSize: 13,
};
const fieldLabel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 11,
  color: "#A5A5B6",
};
const primaryBtn: React.CSSProperties = {
  background: "#00E5A3",
  color: "var(--bg-app)",
  border: "none",
  borderRadius: 6,
  padding: "7px 12px",
  fontSize: 12,
  fontWeight: 600,
  cursor: "pointer",
};
const secondaryBtn: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid var(--border-input)",
  borderRadius: 6,
  color: "#C5C5D2",
  fontSize: 12,
  padding: "5px 10px",
  cursor: "pointer",
};
const dangerBtn: React.CSSProperties = {
  background: "#FF5C5C",
  border: "none",
  borderRadius: 6,
  color: "var(--bg-app)",
  fontSize: 12,
  fontWeight: 600,
  padding: "5px 10px",
  cursor: "pointer",
};
const dangerGhostBtn: React.CSSProperties = {
  background: "transparent",
  border: "1px solid #4A2830",
  borderRadius: 6,
  color: "#FF6B6B",
  fontSize: 12,
  padding: "5px 10px",
  cursor: "pointer",
};
const muted: React.CSSProperties = { fontSize: 12, color: "#8B8B9E", padding: "10px 0" };
const errorStyle: React.CSSProperties = { marginTop: 10, fontSize: 12, color: "#FF6B6B" };
