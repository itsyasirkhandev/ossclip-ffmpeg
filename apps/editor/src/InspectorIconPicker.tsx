import React, { useCallback, useEffect, useState } from "react";
import { onImeSafeEnter } from "./editorApi";
import { blurActive } from "./inspectorHelpers";
import { button, label, numberInput, row, type InspectorProps } from "./inspectorTypes";
import {
  addLibraryOverlay,
  fetchOverlayLibrary,
  iconifySvgPreviewUrl,
  searchIconifyIcons,
  type IconifyIconItem,
  type IconifyScope,
} from "./overlayTrayApi";
import { filterLibrary, libraryFileUrl, type LibraryEntryMeta } from "./overlayTrayModel";

const BUILTIN_ICONS = [
  "sparkles",
  "bolt",
  "rocket",
  "shield",
  "cpu",
  "database",
  "cloud",
  "code",
  "none",
] as const;

const panelStyle: React.CSSProperties = {
  marginTop: 6,
  padding: 8,
  borderRadius: 14,
  background: "#131318",
  border: "1px solid #2A2A33",
  display: "flex",
  flexDirection: "column",
  gap: 8,
};

const gridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: 6,
  maxHeight: 156,
  overflowY: "auto",
  overscrollBehavior: "contain",
};

const tileButtonStyle = (active: boolean): React.CSSProperties => ({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 3,
  padding: "5px 4px",
  borderRadius: 5,
  border: `1px solid ${active ? "#5B8CFF" : "#262630"}`,
  background: active ? "rgba(91, 140, 255, 0.14)" : "#1A1A22",
  color: "#E4E4EC",
  fontSize: 10,
  cursor: "pointer",
  overflow: "hidden",
});

const tileLabelStyle: React.CSSProperties = {
  width: "100%",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  textAlign: "center",
};

function currentLogoSummary(iconValue: string, logoUrl: string): string {
  if (logoUrl.trim()) return "Custom logo";
  return iconValue || "sparkles";
}

const BuiltinIconRow: React.FC<{
  selectedIcon: string;
  hasCustomLogo: boolean;
  onPick: (icon: string) => void;
}> = ({ selectedIcon, hasCustomLogo, onPick }) => (
  <div>
    <div style={{ fontSize: 10, color: "#9A9AA3", marginBottom: 4 }}>Built-in icons</div>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
      {BUILTIN_ICONS.map((icon) => {
        const active = !hasCustomLogo && selectedIcon === icon;
        return (
          <button
            key={icon}
            type="button"
            data-testid={`builtin-icon-${icon}`}
            onClick={() => onPick(icon)}
            style={{
              padding: "3px 7px",
              borderRadius: 4,
              border: `1px solid ${active ? "#5B8CFF" : "#2A2A33"}`,
              background: active ? "rgba(91, 140, 255, 0.16)" : "#1A1A22",
              color: "#E4E4EC",
              fontSize: 11,
              cursor: "pointer",
            }}
          >
            {icon}
          </button>
        );
      })}
    </div>
  </div>
);

const LibraryLogoGrid: React.FC<{
  entries: readonly LibraryEntryMeta[];
  loading: boolean;
  filter: string;
  logoUrl: string;
  onPick: (entry: LibraryEntryMeta) => void;
}> = ({ entries, loading, filter, logoUrl, onPick }) => {
  const visible = filterLibrary(entries, filter);

  if (loading) return <div style={{ fontSize: 11, color: "#9A9AA3" }}>Loading library…</div>;
  if (visible.length === 0) {
    return (
      <div style={{ fontSize: 11, color: "#9A9AA3" }}>
        {entries.length === 0 ? "No logos in Overlay library yet." : "No matching library logos."}
      </div>
    );
  }
  return (
    <div style={gridStyle}>
      {visible.map((entry) => {
        const url = libraryFileUrl(entry.id);
        const labelText = entry.names[0] ?? entry.id;
        return (
          <button
            key={entry.id}
            type="button"
            title={entry.names.join(", ") || entry.id}
            data-testid={`library-icon-${entry.id}`}
            onClick={() => onPick(entry)}
            style={tileButtonStyle(logoUrl === url)}
          >
            <img
              src={url}
              alt={labelText}
              style={{ width: 22, height: 22, objectFit: "contain" }}
            />
            <span style={tileLabelStyle}>{labelText}</span>
          </button>
        );
      })}
    </div>
  );
};

const IconifySearchPanel: React.FC<{
  busyId: string | null;
  onPickIconify: (item: IconifyIconItem) => void;
  onError: (msg: string | null) => void;
}> = ({ busyId, onPickIconify, onError }) => {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<IconifyScope>("all");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<IconifyIconItem[]>([]);

  const runSearch = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      return;
    }
    setSearching(true);
    onError(null);
    try {
      const res = await searchIconifyIcons(trimmed, scope, 24);
      setResults(res.icons);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Iconify search failed");
    } finally {
      setSearching(false);
    }
  }, [query, scope, onError]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: 10, color: "#9A9AA3" }}>Search Iconify</div>
      <div style={{ display: "flex", gap: 4 }}>
        <input
          type="text"
          aria-label="Search Iconify icons"
          value={query}
          placeholder="e.g. convex, nextjs, cloud"
          data-testid="iconify-search-input"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => onImeSafeEnter(e, () => void runSearch())}
          style={{ ...numberInput, flex: 1, minWidth: 0, textAlign: "start" }}
        />
        <select
          aria-label="Iconify scope"
          value={scope}
          onChange={(e) => setScope(e.target.value as IconifyScope)}
          style={{ ...numberInput, width: 64 }}
        >
          <option value="all">all</option>
          <option value="logos">logos</option>
        </select>
        <button
          type="button"
          data-testid="iconify-search-btn"
          disabled={searching}
          onClick={() => void runSearch()}
          style={{ ...button, width: "auto", padding: "4px 8px", fontSize: 11 }}
        >
          {searching ? "…" : "Find"}
        </button>
      </div>
      {results.length > 0 ? (
        <div style={gridStyle}>
          {results.map((item) => (
            <button
              key={item.id}
              type="button"
              title={`${item.displayName} (${item.id})`}
              data-testid={`iconify-result-${item.id}`}
              disabled={busyId !== null}
              onClick={() => onPickIconify(item)}
              style={tileButtonStyle(false)}
            >
              <img
                src={iconifySvgPreviewUrl(item.id)}
                alt={item.displayName}
                style={{ width: 22, height: 22, objectFit: "contain" }}
              />
              <span style={tileLabelStyle}>
                {busyId === item.id ? "Adding…" : item.displayName || item.name}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
};

export const InspectorIconPicker: React.FC<{
  sceneId: string;
  iconValue: string;
  logoUrl: string;
  edits: InspectorProps["edits"];
}> = ({ sceneId, iconValue, logoUrl, edits }) => {
  const [open, setOpen] = useState(false);
  const [library, setLibrary] = useState<LibraryEntryMeta[]>([]);
  const [loadingLib, setLoadingLib] = useState(false);
  const [libFilter, setLibFilter] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setLoadingLib(true);
    void fetchOverlayLibrary()
      .then((entries) => {
        if (active) setLibrary(entries);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load library");
      })
      .finally(() => {
        if (active) setLoadingLib(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const handlePickIconify = async (item: IconifyIconItem) => {
    setBusyId(item.id);
    setError(null);
    try {
      const entry = await addLibraryOverlay({
        name: item.displayName || item.name,
        kind: "logo",
        source: { iconify: { id: item.id } },
      });
      setLibrary((prev) => (prev.some((e) => e.id === entry.id) ? prev : [entry, ...prev]));
      edits.patchProps(sceneId, { logoUrl: libraryFileUrl(entry.id) });
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add Iconify icon");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <div style={row}>
        <span style={label}>icon</span>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {logoUrl.trim() ? (
            <img
              src={logoUrl}
              alt="Selected logo"
              style={{ width: 18, height: 18, objectFit: "contain", borderRadius: 3 }}
            />
          ) : null}
          <button
            type="button"
            data-testid="techbadge-icon-picker-toggle"
            onClick={() => {
              blurActive();
              setOpen((v) => !v);
            }}
            style={{ ...button, width: "auto", padding: "4px 8px", fontSize: 12 }}
          >
            {currentLogoSummary(iconValue, logoUrl)} {open ? "▲" : "▼"}
          </button>
        </div>
      </div>
      {open ? (
        <IconPickerDropdown
          sceneId={sceneId}
          iconValue={iconValue}
          logoUrl={logoUrl}
          edits={edits}
          library={library}
          loadingLib={loadingLib}
          libFilter={libFilter}
          setLibFilter={setLibFilter}
          busyId={busyId}
          error={error}
          onPickIconify={(item) => void handlePickIconify(item)}
          onError={setError}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
};

const IconPickerDropdown: React.FC<{
  sceneId: string;
  iconValue: string;
  logoUrl: string;
  edits: InspectorProps["edits"];
  library: LibraryEntryMeta[];
  loadingLib: boolean;
  libFilter: string;
  setLibFilter: (v: string) => void;
  busyId: string | null;
  error: string | null;
  onPickIconify: (item: IconifyIconItem) => void;
  onError: (msg: string | null) => void;
  onClose: () => void;
}> = ({
  sceneId,
  iconValue,
  logoUrl,
  edits,
  library,
  loadingLib,
  libFilter,
  setLibFilter,
  busyId,
  error,
  onPickIconify,
  onError,
  onClose,
}) => (
  <div data-testid="techbadge-icon-picker-panel" style={panelStyle}>
    <BuiltinIconRow
      selectedIcon={iconValue}
      hasCustomLogo={Boolean(logoUrl.trim())}
      onPick={(icon) => {
        edits.patchProps(sceneId, { icon, logoUrl: "" });
        onClose();
      }}
    />
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 10, color: "#9A9AA3" }}>Overlay library</span>
        {logoUrl.trim() ? (
          <button
            type="button"
            onClick={() => edits.patchProps(sceneId, { logoUrl: "" })}
            style={{
              background: "none",
              border: "none",
              color: "#9A9AA3",
              fontSize: 10,
              cursor: "pointer",
              padding: 0,
            }}
          >
            Clear custom logo
          </button>
        ) : null}
      </div>
      <input
        type="text"
        aria-label="Filter library logos"
        value={libFilter}
        placeholder="Filter library logos…"
        onChange={(e) => setLibFilter(e.target.value)}
        style={{ ...numberInput, width: "100%", textAlign: "start" }}
      />
      <LibraryLogoGrid
        entries={library}
        loading={loadingLib}
        filter={libFilter}
        logoUrl={logoUrl}
        onPick={(entry) => {
          edits.patchProps(sceneId, { logoUrl: libraryFileUrl(entry.id) });
          onClose();
        }}
      />
    </div>
    <IconifySearchPanel busyId={busyId} onPickIconify={onPickIconify} onError={onError} />
    {error ? <div style={{ fontSize: 11, color: "#F87171" }}>{error}</div> : null}
  </div>
);
