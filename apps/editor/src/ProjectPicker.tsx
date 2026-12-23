import React, { useEffect, useRef, useState } from "react";
import { ModalShell } from "./ModalShell";
import { fetchJsonResponse } from "./editorApi";
import { isScrollContinuable, nextRowIndex, splitRecentPath } from "./projectPickerUtils";

type FsEntry = { name: string; path: string; isWorkdir: boolean };
type FsListing = { dir: string; parent: string | null; isWorkdir: boolean; entries: FsEntry[] };

const resolvePickerTargetIndex = (key: string, current: number, count: number): number | null => {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return nextRowIndex(current, 1, count);
  if (key === "ArrowUp") return nextRowIndex(current, -1, count);
  return null;
};

const onPickerListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
  const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
  if (rows.length === 0) return;
  const current = rows.indexOf(document.activeElement as HTMLButtonElement);
  const target = resolvePickerTargetIndex(e.key, current, rows.length);
  if (target === null) return;
  e.preventDefault();
  rows[target]?.focus();
};

const RecentProjectsSection: React.FC<{
  recent: string[];
  busy: boolean;
  recentRef: React.RefObject<HTMLDivElement>;
  overflows: boolean;
  onScroll: () => void;
  onOpen: (path: string) => void;
}> = ({ recent, busy, recentRef, overflows, onScroll, onOpen }) => (
  <div style={{ marginTop: 16, flexShrink: 0 }}>
    <div style={sectionTitle}>recent</div>
    <div
      ref={recentRef}
      className="clipyk-scroll-list"
      style={overflows ? { ...recentList, ...bottomFade } : recentList}
      onScroll={onScroll}
      onKeyDown={onPickerListKeyDown}
      data-testid="project-recent-list"
    >
      {recent.map((p) => {
        const { head, tail } = splitRecentPath(p);
        return (
          <button
            key={p}
            data-testid="project-recent"
            className="clipyk-picker-row"
            style={{ ...entryButton, ...recentRow }}
            disabled={busy}
            onClick={() => onOpen(p)}
            title={p}
          >
            <span style={{ color: "var(--accent-brand)", flexShrink: 0 }}>▸</span>
            <span style={recentText}>
              <span style={recentTail}>{tail}</span>
              {head ? <span style={recentHead}>{head}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  </div>
);

const DirectoryBrowseSection: React.FC<{
  listing: FsListing | null;
  busy: boolean;
  listRef: React.RefObject<HTMLDivElement>;
  overflows: boolean;
  onScroll: () => void;
  onBrowse: (dir: string) => void;
  onOpen: (path: string) => void;
}> = ({ listing, busy, listRef, overflows, onScroll, onBrowse, onOpen }) => (
  <div style={browseSection}>
    <div style={sectionTitle}>browse</div>
    <div style={{ color: "var(--text-faint)", fontSize: 12, marginBottom: 6 }}>
      Folders only. Hidden ones are omitted, and any projects produced inside a folder show up
      directly as <span style={{ color: "var(--accent-brand)" }}>▸ .clipyk/…</span> entries.
    </div>
    {listing ? (
      <>
        <div style={pathRow}>
          <span style={pathText} title={listing.dir}>
            {listing.dir}
          </span>
          {listing.isWorkdir ? (
            <button
              data-testid="project-open-current"
              style={openHereButton}
              disabled={busy}
              onClick={() => onOpen(listing.dir)}
            >
              open this project
            </button>
          ) : null}
        </div>
        <div
          ref={listRef}
          className="clipyk-scroll-list"
          style={overflows ? { ...entryList, ...bottomFade } : entryList}
          onScroll={onScroll}
          onKeyDown={onPickerListKeyDown}
          data-testid="project-fs-list"
        >
          {listing.parent ? (
            <button
              data-testid="project-fs-up"
              aria-label="Parent directory"
              className="clipyk-picker-row"
              style={entryButton}
              disabled={busy}
              onClick={() => onBrowse(listing.parent!)}
            >
              <span style={{ color: "var(--text-faint)", flexShrink: 0 }}>↑</span>
              <span style={entryName}>..</span>
            </button>
          ) : null}
          {listing.entries.map((e) => (
            <button
              key={e.path}
              data-testid={e.isWorkdir ? "project-fs-workdir" : "project-fs-dir"}
              className={`clipyk-picker-row${e.isWorkdir ? " is-workdir" : ""}`}
              style={entryButton}
              disabled={busy}
              onClick={() => (e.isWorkdir ? onOpen(e.path) : onBrowse(e.path))}
              title={e.path}
            >
              <span
                style={{
                  flexShrink: 0,
                  color: e.isWorkdir ? "var(--accent-brand)" : "var(--text-faint)",
                }}
              >
                {e.isWorkdir ? "▸" : "▪"}
              </span>
              <span style={entryName}>
                {e.name}
                {e.isWorkdir ? null : <span style={{ color: "var(--text-faint)" }}>/</span>}
              </span>
              {e.isWorkdir ? <span style={workdirBadge}>project</span> : null}
            </button>
          ))}
          {listing.entries.length === 0 ? (
            <div style={{ color: "var(--text-faint)", fontSize: 12, padding: "6px 8px" }}>
              no folders here
            </div>
          ) : null}
        </div>
      </>
    ) : (
      <div style={{ color: "var(--text-faint)", fontSize: 13 }}>loading…</div>
    )}
  </div>
);

async function loadFsListing(dir?: string, signal?: AbortSignal): Promise<FsListing> {
  const res = await fetchJsonResponse<FsListing & { error?: string }>(
    `/api/fs${dir ? `?dir=${encodeURIComponent(dir)}` : ""}`,
    { signal },
  );
  if (!res.ok) throw new Error(res.body?.error ?? `listing failed: ${res.status}`);
  return res.body;
}

function toPickerError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function useProjectPickerState(recent: string[], onOpen: (path: string) => Promise<string | null>) {
  const [listing, setListing] = useState<FsListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const recentRef = useRef<HTMLDivElement | null>(null);
  const [listOverflows, setListOverflows] = useState(false);
  const [recentOverflows, setRecentOverflows] = useState(false);

  const recomputeListOverflow = (): void => {
    setListOverflows(listRef.current ? isScrollContinuable(listRef.current) : false);
  };
  const recomputeRecentOverflow = (): void => {
    setRecentOverflows(recentRef.current ? isScrollContinuable(recentRef.current) : false);
  };

  const browse = async (dir?: string, signal?: AbortSignal): Promise<void> => {
    try {
      setListing(await loadFsListing(dir, signal));
    } catch (err) {
      if (!signal?.aborted) setError(toPickerError(err));
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    void browse(undefined, controller.signal);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const recompute = (): void => {
      recomputeListOverflow();
      recomputeRecentOverflow();
    };
    recompute();
    window.addEventListener("resize", recompute);
    return () => window.removeEventListener("resize", recompute);
  }, [listing, recent]);

  const open = (path: string): void => {
    setBusy(true);
    setError(null);
    void onOpen(path).then((err) => {
      setBusy(false);
      if (err) setError(err);
    });
  };

  return {
    listing,
    error,
    busy,
    listRef,
    recentRef,
    listOverflows,
    recentOverflows,
    recomputeListOverflow,
    recomputeRecentOverflow,
    browse,
    open,
  };
}

export const ProjectPicker: React.FC<{
  recent: string[];
  required: boolean;
  onOpen: (path: string) => Promise<string | null>;
  onClose: () => void;
}> = ({ recent, required, onOpen, onClose }) => {
  const state = useProjectPickerState(recent, onOpen);

  return (
    <ModalShell
      onClose={onClose}
      title={required ? "Open a project" : "Switch project"}
      subtitle={
        <>A project is a work directory written by `clipyk produce`, holding render-props.json.</>
      }
      testId="project-picker"
      close={required ? "none" : "chip"}
      closeLabel="esc close"
      closeTestId={required ? undefined : "project-picker-close"}
      dismissable={!required}
      mono
      width={620}
      layout="flex"
      panelStyle={{
        maxHeight: "82vh",
        padding: "20px 26px 26px",
        overflow: "hidden",
      }}
    >
      {state.error ? (
        <div data-testid="project-picker-error" style={errorLine}>
          {state.error}
        </div>
      ) : null}
      {recent.length > 0 ? (
        <RecentProjectsSection
          recent={recent}
          busy={state.busy}
          recentRef={state.recentRef}
          overflows={state.recentOverflows}
          onScroll={state.recomputeRecentOverflow}
          onOpen={state.open}
        />
      ) : null}
      <DirectoryBrowseSection
        listing={state.listing}
        busy={state.busy}
        listRef={state.listRef}
        overflows={state.listOverflows}
        onScroll={state.recomputeListOverflow}
        onBrowse={(dir) => void state.browse(dir)}
        onOpen={state.open}
      />
    </ModalShell>
  );
};

const errorLine: React.CSSProperties = {
  marginTop: 12,
  fontSize: 13,
  color: "#FF5C5C",
};

const sectionTitle: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 700,
  color: "#8ab4f8",
  marginBottom: 6,
};

const pathRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  marginBottom: 6,
};

const pathText: React.CSSProperties = {
  fontSize: 12,
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
  color: "var(--text-muted)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const openHereButton: React.CSSProperties = {
  flexShrink: 0,
  fontSize: 12,
  fontWeight: 700,
  color: "var(--bg-app)",
  background: "var(--accent-brand)",
  border: "1px solid #FFE14D",
  borderRadius: 6,
  padding: "4px 10px",
  cursor: "pointer",
};

const browseSection: React.CSSProperties = {
  marginTop: 16,
  display: "flex",
  flexDirection: "column",
  flex: 1,
  minHeight: 0,
};

const recentList: React.CSSProperties = {
  maxHeight: 218,
  overflowY: "auto",
  overscrollBehavior: "contain",
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  gap: 2,
};

const entryList: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  overscrollBehavior: "contain",
  display: "flex",
  flexDirection: "column",
  gap: 2,
};

const bottomFade: React.CSSProperties = {
  maskImage: "linear-gradient(to bottom, black calc(100% - 24px), transparent 100%)",
  WebkitMaskImage: "linear-gradient(to bottom, black calc(100% - 24px), transparent 100%)",
};

const entryButton: React.CSSProperties = {
  flexShrink: 0,
  minHeight: 34,
  display: "flex",
  alignItems: "center",
  gap: 8,
  width: "100%",
  boxSizing: "border-box",
  textAlign: "left",
  fontFamily: "inherit",
  fontSize: 13,
  lineHeight: 1.4,
  borderRadius: 6,
  padding: "6px 10px",
  cursor: "pointer",
  overflow: "hidden",
};

const entryName: React.CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const recentRow: React.CSSProperties = {
  minHeight: 46,
  alignItems: "center",
};

const recentText: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  minWidth: 0,
};

const recentTail: React.CSSProperties = {
  color: "var(--text-primary)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const recentHead: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-faint)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const workdirBadge: React.CSSProperties = {
  marginLeft: 10,
  fontSize: 11,
  fontWeight: 700,
  color: "var(--accent-brand)",
};
