import React from "react";
import { formatElapsed, renderProgress } from "./renderStatus";
import type { AppState } from "./useAppController";
import { ghostButton, progressInner, progressOuter, renderStatusRow } from "./appStyles";

function formatRunningLabel(render: NonNullable<AppState["render"]>, pct: number | null): string {
  const elapsed =
    render.startedAt != null ? ` · ${formatElapsed(render.startedAt, Date.now())}` : "";
  const progress = pct !== null ? ` · ${pct}%` : "";
  return `rendering${elapsed}${progress}`;
}

export const AppRenderRunningRow: React.FC<{
  render: NonNullable<AppState["render"]>;
  renderLogsToggle: React.ReactNode;
}> = ({ render, renderLogsToggle }) => {
  if (!render.running) return null;
  const pct = renderProgress(render.lines);
  return (
    <div data-testid="render-status" style={renderStatusRow}>
      <span className="clipyk-spin" aria-hidden />
      <span style={{ color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
        {formatRunningLabel(render, pct)}
      </span>
      {pct !== null ? (
        <div style={progressOuter}>
          <div
            data-testid="render-progress-bar"
            className="clipyk-progress-fill"
            style={{ ...progressInner, transform: `scaleX(${pct / 100})` }}
          />
        </div>
      ) : null}
      <button
        className="clipyk-btn"
        data-testid="render-cancel"
        style={{ ...ghostButton, padding: "2px 8px" }}
        onClick={() => void fetch("/api/render/cancel", { method: "POST" })}
      >
        Cancel
      </button>
      {renderLogsToggle}
    </div>
  );
};

export const AppRenderSucceededRow: React.FC<{
  render: NonNullable<AppState["render"]>;
  setRender: AppState["setRender"];
  renderLogsToggle: React.ReactNode;
}> = ({ render, setRender, renderLogsToggle }) => {
  if (!render.succeeded) return null;
  const elapsed =
    render.startedAt != null && render.finishedAt !== undefined
      ? ` · ${formatElapsed(render.startedAt, render.finishedAt)}`
      : "";
  return (
    <div data-testid="render-succeeded" style={renderStatusRow}>
      <span style={{ color: "var(--accent-success)", fontVariantNumeric: "tabular-nums" }}>
        ✓ done{elapsed}
      </span>
      <button
        className="clipyk-btn"
        data-testid="render-open-folder"
        style={{ ...ghostButton, padding: "2px 8px" }}
        onClick={() => void fetch("/api/reveal-output", { method: "POST" }).catch(() => {})}
        title="Reveal the rendered file in your file manager"
      >
        Open folder
      </button>
      <button
        className="clipyk-btn"
        style={{ ...ghostButton, padding: "2px 8px" }}
        onClick={() => setRender(null)}
      >
        Dismiss
      </button>
      {renderLogsToggle}
    </div>
  );
};

function renderFailurePresentation(render: NonNullable<AppState["render"]>) {
  if (render.cancelled) {
    return { color: "#9A9AA3", testId: "render-cancelled", label: "render cancelled" };
  }
  return {
    color: "#FF5C5C",
    testId: "render-failed",
    label: `render failed (exit ${render.failed})`,
  };
}

export const AppRenderFailedRow: React.FC<{
  render: NonNullable<AppState["render"]>;
  setRender: AppState["setRender"];
  renderLogsToggle: React.ReactNode;
}> = ({ render, setRender, renderLogsToggle }) => {
  if (render.failed === undefined) return null;
  const ui = renderFailurePresentation(render);
  return (
    <div style={{ color: ui.color, marginBottom: 4 }} data-testid={ui.testId}>
      {ui.label}
      <button
        className="clipyk-btn"
        style={{ ...ghostButton, marginLeft: 10, padding: "2px 8px" }}
        onClick={() => setRender(null)}
      >
        Dismiss
      </button>
      <span style={{ marginLeft: 6 }}>{renderLogsToggle}</span>
    </div>
  );
};
