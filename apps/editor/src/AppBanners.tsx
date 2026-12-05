import React, { useEffect, useRef } from "react";
import { withStableKeys } from "@ossclip/core/browser";
import { migrationLossNotices } from "./captionAnchors";
import type { AppState } from "./useAppController";
import {
  AppRenderFailedRow,
  AppRenderRunningRow,
  AppRenderSucceededRow,
} from "./AppTopBarAndModals";
import { pinnedInfoLines } from "./renderStatus";
import { ghostButton, reanchorNotice, renderLog } from "./appStyles";

const AppRenderStatusBanner: React.FC<{ s: AppState }> = ({ s }) => {
  const { render, setRender, logsOpen, setLogsOpen } = s;
  const renderLogsToggle = (
    <button
      type="button"
      data-testid="render-logs-toggle"
      className="ossclip-btn"
      style={{ ...ghostButton, padding: "2px 8px" }}
      onClick={() => setLogsOpen((v) => !v)}
      aria-expanded={logsOpen}
      title={logsOpen ? "Collapse the log" : "Expand the log"}
    >
      {logsOpen ? "▾ logs" : "▸ logs"}
    </button>
  );
  return (
    <>
      {render ? (
        <div
          data-testid="render-log"
          style={{
            ...renderLog,
            borderColor: render.failed !== undefined ? "#FF5C5C" : "#2A2A33",
          }}
        >
          <AppRenderFailedRow render={render} setRender={setRender} renderLogsToggle={renderLogsToggle} />
          <AppRenderSucceededRow render={render} setRender={setRender} renderLogsToggle={renderLogsToggle} />
          <AppRenderRunningRow render={render} renderLogsToggle={renderLogsToggle} />
          {logsOpen ? (
            <>
              {/* Provider + token/cost lines pinned above the tail (R13):
                  they print early and would scroll away long before anyone
                  wonders what this run cost. Only lines the run actually
                  printed — a cached replay has no cost to report. */}
              {pinnedInfoLines(render.lines).map((l) => (
                <div key={l} data-testid="render-pinned" style={{ color: "#C9C9D4" }}>
                  {l}
                </div>
              ))}
              <LogTail lines={render.lines} />
            </>
          ) : null}
        </div>
      ) : null}
    </>
  );
};

const DismissibleNotice: React.FC<{
  testId: string;
  onDismiss: () => void;
  children: React.ReactNode;
}> = ({ testId, onDismiss, children }) => (
  <div data-testid={testId} style={reanchorNotice}>
    {children}
    <button
      className="ossclip-btn"
      style={{ ...ghostButton, marginLeft: 10, padding: "2px 8px" }}
      onClick={onDismiss}
    >
      Dismiss
    </button>
  </div>
);

const NoticeLines: React.FC<{ lines: string[] }> = ({ lines }) => (
  <>
    {withStableKeys(lines, (l) => l).map(({ key, item }) => (
      <div key={key}>{item}</div>
    ))}
  </>
);

const AppCaptionNotices: React.FC<{ s: AppState }> = ({ s }) => {
  const {
    migrationLossLines, renderCaptionLoss, dismissedMigration, setDismissedMigration,
    setCaptionMigrationLoss, setRenderCaptionLoss, showDropNotice, droppedEditLines,
    setDismissedDrops, dropNoticeSignature,
  } = s;
  const combinedMigration = [...migrationLossLines, ...renderCaptionLoss];
  const showMigration =
    (migrationLossLines.length > 0 || renderCaptionLoss.length > 0) &&
    combinedMigration.join("\n") !== dismissedMigration;
  return (
    <>
      {showMigration ? (
        <DismissibleNotice
          testId="caption-migration-notice"
          onDismiss={() => {
            setDismissedMigration(combinedMigration.join("\n"));
            setCaptionMigrationLoss([]);
            setRenderCaptionLoss([]);
          }}
        >
          <NoticeLines lines={combinedMigration} />
        </DismissibleNotice>
      ) : null}
      {showDropNotice ? (
        <DismissibleNotice
          testId="caption-dropped-notice"
          onDismiss={() => setDismissedDrops(dropNoticeSignature)}
        >
          <NoticeLines lines={droppedEditLines} />
        </DismissibleNotice>
      ) : null}
    </>
  );
};

export const AppBanners: React.FC<{ s: AppState }> = ({ s }) => {
  const {
    dirtyDiscardedNotice, setDirtyDiscardedNotice, saveBlockedNotice, setSaveBlockedNotice,
    renderRefusedNotice, setRenderRefusedNotice, clockRefusedNotice, setClockRefusedNotice,
  } = s;
  return (
    <>
      <AppRenderStatusBanner s={s} />
      {dirtyDiscardedNotice ? (
        <DismissibleNotice testId="reanchor-notice" onDismiss={() => setDirtyDiscardedNotice(false)}>
          Render re-anchored your saved cuts and splits. Edits made while it ran were dropped, not
          merged, to avoid overwriting that anchor.
        </DismissibleNotice>
      ) : null}
      <AppCaptionNotices s={s} />
      {saveBlockedNotice ? (
        <DismissibleNotice
          testId="save-blocked-notice"
          onDismiss={() => setSaveBlockedNotice(false)}
        >
          Can't save while a render is running because it's writing its own overrides.json right now. Wait
          for it to finish (or cancel it) before saving.
        </DismissibleNotice>
      ) : null}
      {renderRefusedNotice !== null ? (
        <DismissibleNotice
          testId="render-refused-notice"
          onDismiss={() => setRenderRefusedNotice(null)}
        >
          Render didn't start: {renderRefusedNotice}
        </DismissibleNotice>
      ) : null}
      {clockRefusedNotice !== null ? (
        <DismissibleNotice
          testId="clock-refused-notice"
          onDismiss={() => setClockRefusedNotice(null)}
        >
          {clockRefusedNotice}
        </DismissibleNotice>
      ) : null}
    </>
  );
};


const LogTail: React.FC<{ lines: string[] }> = ({ lines }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [lines]);
  return (
    <div
      ref={ref}
      data-testid="render-tail"
      onScroll={(e) => {
        const el = e.currentTarget;
        stickRef.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
      }}
      style={{ maxHeight: 220, overflowY: "auto" }}
    >
      {withStableKeys(lines, (l) => l).map(({ key, item }) => (
        <div key={key}>{item}</div>
      ))}
    </div>
  );
};

