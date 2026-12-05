import React, { useEffect, useState } from "react";
import {
  iconifySvgPreviewUrl,
  searchIconifyIcons,
  type IconifyIconItem,
  type IconifyScope,
} from "./overlayTrayApi";

const MONO_SWATCHES = [
  { hex: "#FFFFFF", label: "White" },
  { hex: "#00E5A3", label: "Mint" },
  { hex: "#5B8CFF", label: "Blue" },
  { hex: "#F0B429", label: "Gold" },
  { hex: "#FF6B6B", label: "Coral" },
  { hex: "#111118", label: "Black" },
] as const;

const BG_SWATCHES = [
  { hex: "#FFFFFF", label: "White" },
  { hex: "#F3F4F6", label: "Light" },
  { hex: "#111116", label: "Dark" },
  { hex: "#000000", label: "Black" },
] as const;

interface SearchState {
  status: "idle" | "loading" | "ok" | "error";
  icons: IconifyIconItem[];
  total: number;
  error: string | null;
}

const INITIAL_SEARCH: SearchState = { status: "idle", icons: [], total: 0, error: null };

function useIconifySearch(query: string, scope: IconifyScope, delayMs: number): SearchState {
  const [state, setState] = useState<SearchState>(INITIAL_SEARCH);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === "") {
      setState(INITIAL_SEARCH);
      return;
    }
    let cancelled = false;
    setState((prev) => ({ ...prev, status: "loading", error: null }));
    const timer = setTimeout(() => {
      void searchIconifyIcons(trimmed, scope)
        .then((res) => {
          if (!cancelled) setState({ status: "ok", icons: res.icons, total: res.total, error: null });
        })
        .catch((e: unknown) => {
          if (!cancelled) {
            setState({
              status: "error",
              icons: [],
              total: 0,
              error: e instanceof Error ? e.message : String(e),
            });
          }
        });
    }, delayMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, scope, delayMs]);

  return state;
}

const IconifyBgControls: React.FC<{
  bgColor: string | undefined;
  onBgChange: (hex: string | undefined) => void;
}> = ({ bgColor, onBgChange }) => (
  <div style={swatchGroup} role="group" aria-label="SVG badge background color">
    <span style={swatchLabel}>Background</span>
    <button
      type="button"
      data-testid="iconify-bg-transparent"
      aria-label="Transparent background"
      aria-pressed={bgColor === undefined}
      title="Transparent (no background)"
      onClick={() => onBgChange(undefined)}
      style={{
        ...swatchBtn,
        background: "repeating-conic-gradient(#3A3A48 0% 25%, #1A1A24 0% 50%) 50% / 8px 8px",
        outline: bgColor === undefined ? "2px solid #00E5A3" : "1px solid #3A3A48",
        outlineOffset: bgColor === undefined ? 1 : 0,
      }}
    />
    {BG_SWATCHES.map((s) => (
      <button
        key={s.hex}
        type="button"
        data-testid={`iconify-bg-${s.label.toLowerCase()}`}
        aria-label={`${s.label} background for SVG`}
        aria-pressed={bgColor?.toUpperCase() === s.hex}
        title={`${s.label} (${s.hex})`}
        onClick={() => onBgChange(s.hex)}
        style={{
          ...swatchBtn,
          background: s.hex,
          outline: bgColor?.toUpperCase() === s.hex ? "2px solid #00E5A3" : "1px solid #3A3A48",
          outlineOffset: bgColor?.toUpperCase() === s.hex ? 1 : 0,
        }}
      />
    ))}
    <input
      type="color"
      data-testid="iconify-bg-custom"
      aria-label="Custom background color"
      title="Pick a custom background color"
      value={bgColor ?? "#ffffff"}
      onChange={(e) => onBgChange(e.target.value)}
      style={customColorInput}
    />
  </div>
);

const IconifyControlsRow: React.FC<{
  scope: IconifyScope;
  monoColor: string;
  bgColor: string | undefined;
  onScopeChange: (scope: IconifyScope) => void;
  onColorChange: (hex: string) => void;
  onBgChange: (hex: string | undefined) => void;
}> = ({ scope, monoColor, bgColor, onScopeChange, onColorChange, onBgChange }) => (
  <div style={controlsRow}>
    <div style={scopeGroup} role="group" aria-label="Iconify collection scope">
      <button
        type="button"
        data-testid="iconify-scope-logos"
        aria-pressed={scope === "logos"}
        onClick={() => onScopeChange("logos")}
        style={scope === "logos" ? scopeBtnActive : scopeBtn}
      >
        Brand logos
      </button>
      <button
        type="button"
        data-testid="iconify-scope-all"
        aria-pressed={scope === "all"}
        onClick={() => onScopeChange("all")}
        style={scope === "all" ? scopeBtnActive : scopeBtn}
      >
        All icons
      </button>
    </div>
    <div style={swatchGroup} role="group" aria-label="Monochrome icon color">
      <span style={swatchLabel}>Tint</span>
      {MONO_SWATCHES.map((s) => (
        <button
          key={s.hex}
          type="button"
          data-testid={`iconify-color-${s.label.toLowerCase()}`}
          aria-label={`${s.label} tint for monochrome icons`}
          aria-pressed={monoColor === s.hex}
          title={`${s.label} (${s.hex})`}
          onClick={() => onColorChange(s.hex)}
          style={{
            ...swatchBtn,
            background: s.hex,
            outline: monoColor === s.hex ? "2px solid #00E5A3" : "1px solid #3A3A48",
            outlineOffset: monoColor === s.hex ? 1 : 0,
          }}
        />
      ))}
    </div>
    <IconifyBgControls bgColor={bgColor} onBgChange={onBgChange} />
  </div>
);

const IconifyResultsGrid: React.FC<{
  state: SearchState;
  scope: IconifyScope;
  monoColor: string;
  bgColor: string | undefined;
  selectedId: string | null;
  busy: boolean;
  onSelect: (item: IconifyIconItem, color: string | undefined, bg: string | undefined) => void;
}> = ({ state, scope, monoColor, bgColor, selectedId, busy, onSelect }) => {
  if (state.status === "idle") {
    return (
      <div data-testid="iconify-empty" style={muted}>
        Type a brand or tool name to search Iconify (for example: React, Docker, Stripe, GitHub).
      </div>
    );
  }
  if (state.status === "loading") {
    return (
      <div data-testid="iconify-loading" style={muted}>
        Searching Iconify…
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div data-testid="iconify-error" role="alert" style={errorStyle}>
        {state.error}
      </div>
    );
  }
  if (state.icons.length === 0) {
    return (
      <div data-testid="iconify-no-results" style={muted}>
        {scope === "logos"
          ? "No brand logos matched. Try switching to All icons."
          : "No icons matched that search."}
      </div>
    );
  }
  return (
    <div data-testid="iconify-grid" style={grid}>
      {state.icons.map((item) => {
        const tint = item.hasPalette ? undefined : monoColor;
        const active = selectedId === item.id;
        return (
          <button
            key={item.id}
            type="button"
            data-testid={`iconify-item-${item.id}`}
            data-selected={active ? "true" : undefined}
            disabled={busy}
            title={`${item.displayName} (${item.id})`}
            onClick={() => onSelect(item, tint, bgColor)}
            style={active ? tileActive : tile}
          >
            <img
              src={iconifySvgPreviewUrl(item.id, tint, bgColor)}
              alt=""
              width={40}
              height={40}
              draggable={false}
              style={tileImg}
            />
            <span style={tileName}>{item.displayName}</span>
            <span style={tilePrefix}>{item.prefix}</span>
          </button>
        );
      })}
    </div>
  );
};

export interface OverlayTrayIconifyProps {
  initialQuery?: string;
  selectedId: string | null;
  busy: boolean;
  searchDelayMs: number;
  onSelectIcon: (item: IconifyIconItem, color: string | undefined, bg?: string | undefined) => void;
}

export const OverlayTrayIconify: React.FC<OverlayTrayIconifyProps> = ({
  initialQuery = "",
  selectedId,
  busy,
  searchDelayMs,
  onSelectIcon,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [scope, setScope] = useState<IconifyScope>("logos");
  const [monoColor, setMonoColor] = useState("#FFFFFF");
  const [bgColor, setBgColor] = useState<string | undefined>(undefined);
  const search = useIconifySearch(query, scope, searchDelayMs);

  const handleColorChange = (nextHex: string) => {
    setMonoColor(nextHex);
    const current = selectedId ? search.icons.find((i) => i.id === selectedId) : undefined;
    if (current && !current.hasPalette) onSelectIcon(current, nextHex, bgColor);
  };

  const handleBgChange = (nextBg: string | undefined) => {
    setBgColor(nextBg);
    const current = selectedId ? search.icons.find((i) => i.id === selectedId) : undefined;
    if (current) onSelectIcon(current, current.hasPalette ? undefined : monoColor, nextBg);
  };

  return (
    <div data-testid="overlay-tray-iconify">
      <input
        data-testid="iconify-search"
        type="text"
        aria-label="Search Iconify logos and icons"
        placeholder="Search Iconify (e.g. react, stripe, docker, youtube)"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        style={{ ...textInput, marginTop: 10, width: "100%", boxSizing: "border-box" }}
      />
      <IconifyControlsRow
        scope={scope}
        monoColor={monoColor}
        bgColor={bgColor}
        onScopeChange={setScope}
        onColorChange={handleColorChange}
        onBgChange={handleBgChange}
      />
      <IconifyResultsGrid
        state={search}
        scope={scope}
        monoColor={monoColor}
        bgColor={bgColor}
        selectedId={selectedId}
        busy={busy}
        onSelect={onSelectIcon}
      />
    </div>
  );
};

const textInput: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  padding: "7px 10px",
  color: "#EDEDF2",
  fontSize: 13,
};

const controlsRow: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 8,
  marginTop: 8,
};

const scopeGroup: React.CSSProperties = {
  display: "flex",
  gap: 4,
};

const scopeBtn: React.CSSProperties = {
  background: "#1A1A24",
  border: "1px solid #2C2C38",
  borderRadius: 5,
  color: "#A5A5B6",
  fontSize: 11,
  padding: "4px 8px",
  cursor: "pointer",
};

const scopeBtnActive: React.CSSProperties = {
  ...scopeBtn,
  border: "1px solid #00E5A3",
  color: "#EDEDF2",
};

const swatchGroup: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 5,
};

const swatchLabel: React.CSSProperties = {
  fontSize: 11,
  color: "#8B8B9E",
  marginRight: 2,
};

const swatchBtn: React.CSSProperties = {
  width: 16,
  height: 16,
  borderRadius: 999,
  border: "none",
  padding: 0,
  cursor: "pointer",
};

const customColorInput: React.CSSProperties = {
  width: 20,
  height: 18,
  padding: 0,
  border: "1px solid #3A3A48",
  borderRadius: 4,
  background: "transparent",
  cursor: "pointer",
};

const grid: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))",
  gap: 8,
  marginTop: 10,
  maxHeight: 210,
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
  gap: 4,
  cursor: "pointer",
  color: "#EDEDF2",
};

const tileActive: React.CSSProperties = {
  ...tile,
  border: "1px solid #00E5A3",
  background: "#162425",
};

const tileImg: React.CSSProperties = {
  width: 40,
  height: 40,
  objectFit: "contain",
};

const tileName: React.CSSProperties = {
  fontSize: 11,
  color: "#E2E2EC",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  maxWidth: "100%",
};

const tilePrefix: React.CSSProperties = {
  fontSize: 10,
  color: "#8B8B9E",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  maxWidth: "100%",
};

const muted: React.CSSProperties = {
  fontSize: 12,
  color: "#8B8B9E",
  padding: "10px 0",
};

const errorStyle: React.CSSProperties = {
  marginTop: 10,
  fontSize: 12,
  color: "#FF6B6B",
};
