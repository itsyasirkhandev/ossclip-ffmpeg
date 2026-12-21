import React, { useEffect, useRef } from "react";
import { withStableKeys } from "@clipyk/core/browser";
import type { AppState } from "./useAppController";
import {
  AppRenderFailedRow,
  AppRenderRunningRow,
  AppRenderSucceededRow,
} from "./AppTopBarAndModals";
import { pinnedInfoLines } from "./renderStatus";
import { ghostButton, reanchorNotice, renderLog } from "./appStyles";

const RenderLogsToggle: React.FC<{
  logsOpen: boolean;
  onToggle: () => void;
}> = ({ logsOpen, onToggle }) => (
  <button
    type="button"
    data-testid="render-logs-toggle"
    className="clipyk-btn"
    style={{ ...ghostButton, padding: "2px 8px" }}
    onClick={onToggle}
    aria-expanded={logsOpen}
    title={logsOpen ? "Collapse the log" : "Expand the log"}
  >
    {logsOpen ? "▾ logs" : "▸ logs"}
  </button>
);

const RenderLogsBody: React.FC<{ lines: string[] }> = ({ lines }) => (
  <>
    {pinnedInfoLines(lines).map((l) => (
      <div key={l} data-testid="render-pinned" style={{ color: "#C9C9D4" }}>
        {l}
      </div>
    ))}
    <LogTail lines={lines} />
  </>
);

const AppRenderStatusBanner: React.FC<{ s: AppState }> = ({ s }) => {
  const { render, setRender, logsOpen, setLogsOpen } = s;
  if (!render) return null;
  const renderLogsToggle = (
    <RenderLogsToggle logsOpen={logsOpen} onToggle={() => setLogsOpen((v) => !v)} />
  );
  return (
    <div
      data-testid="render-log"
      style={{
        ...renderLog,
        borderColor: render.failed !== undefined ? "#FF5C5C" : "#2A2A33",
      }}
    >
      <AppRenderFailedRow
        render={render}
        setRender={setRender}
        renderLogsToggle={renderLogsToggle}
      />
      <AppRenderSucceededRow
        render={render}
        setRender={setRender}
        renderLogsToggle={renderLogsToggle}
      />
      <AppRenderRunningRow render={render} renderLogsToggle={renderLogsToggle} />
      {logsOpen ? <RenderLogsBody lines={render.lines} /> : null}
    </div>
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
      className="clipyk-btn"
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

function shouldShowMigrationNotice(
  migrationLossLines: readonly string[],
  renderCaptionLoss: readonly string[],
  combined: readonly string[],
  dismissedMigration: string | null,
): boolean {
  if (!(migrationLossLines.length > 0 || renderCaptionLoss.length > 0)) return false;
  return combined.join("\n") !== dismissedMigration;
}

const AppCaptionNotices: React.FC<{ s: AppState }> = ({ s }) => {
  const {
    migrationLossLines,
    renderCaptionLoss,
    dismissedMigration,
    setDismissedMigration,
    setCaptionMigrationLoss,
    setRenderCaptionLoss,
    showDropNotice,
    droppedEditLines,
    setDismissedDrops,
    dropNoticeSignature,
  } = s;
  const combinedMigration = [...migrationLossLines, ...renderCaptionLoss];
  const showMigration = shouldShowMigrationNotice(
    migrationLossLines,
    renderCaptionLoss,
    combinedMigration,
    dismissedMigration,
  );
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

const AppSaveNotices: React.FC<{ s: AppState }> = ({ s }) => (
  <>
    {s.dirtyDiscardedNotice ? (
      <DismissibleNotice
        testId="reanchor-notice"
        onDismiss={() => s.setDirtyDiscardedNotice(false)}
      >
        Render re-anchored your saved cuts and splits. Edits made while it ran were dropped, not
        merged, to avoid overwriting that anchor.
      </DismissibleNotice>
    ) : null}
    {s.saveBlockedNotice ? (
      <DismissibleNotice
        testId="save-blocked-notice"
        onDismiss={() => s.setSaveBlockedNotice(false)}
      >
        Can&apos;t save while a render is running because it&apos;s writing its own overrides.json
        right now. Wait for it to finish (or cancel it) before saving.
      </DismissibleNotice>
    ) : null}
  </>
);

const AppRefusalNotices: React.FC<{ s: AppState }> = ({ s }) => (
  <>
    {s.renderRefusedNotice !== null ? (
      <DismissibleNotice
        testId="render-refused-notice"
        onDismiss={() => s.setRenderRefusedNotice(null)}
      >
        Render didn&apos;t start: {s.renderRefusedNotice}
      </DismissibleNotice>
    ) : null}
    {s.clockRefusedNotice !== null ? (
      <DismissibleNotice
        testId="clock-refused-notice"
        onDismiss={() => s.setClockRefusedNotice(null)}
      >
        {s.clockRefusedNotice}
      </DismissibleNotice>
    ) : null}
  </>
);

export const AppBanners: React.FC<{ s: AppState }> = ({ s }) => (
  <>
    <AppRenderStatusBanner s={s} />
    <AppSaveNotices s={s} />
    <AppCaptionNotices s={s} />
    <AppRefusalNotices s={s} />
  </>
);

const LogTail: React.FC<{ lines: string[] }> = ({ lines }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stickRef.current && lines.length >= 0) el.scrollTop = el.scrollHeight;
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
