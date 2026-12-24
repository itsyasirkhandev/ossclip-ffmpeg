import React, { type ReactElement } from "react";
import type { Theme } from "@clipyk/core/browser";

export interface MehulSceneProps {
  props: Record<string, unknown>;
  theme: Theme;
}

function asStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : fallback;
}

function asRecordList(v: unknown): Record<string, unknown>[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null);
}

export function SocialPostCard({ props, theme }: MehulSceneProps): ReactElement {
  return (
    <div
      style={{
        background: "#111318",
        border: "2px solid #262A34",
        borderRadius: 22,
        padding: 28,
        color: theme.fg,
      }}
    >
      <div style={{ fontWeight: 700, fontSize: 24 }}>
        {asStr(props.author, "Update")}{" "}
        <span style={{ color: theme.muted, fontSize: 18 }}>{asStr(props.handle)}</span>
      </div>
      <div style={{ marginTop: 14, fontSize: 24, lineHeight: 1.4 }}>{asStr(props.body)}</div>
    </div>
  );
}

export function BrowserDocCard({ props, theme }: MehulSceneProps): ReactElement {
  const light = props.themeMode !== "dark";
  return (
    <div
      style={{
        background: light ? "#F8FAFC" : "#111318",
        borderRadius: 20,
        padding: 28,
        color: light ? "#0F172A" : theme.fg,
      }}
    >
      <div style={{ fontSize: 16, opacity: 0.7, marginBottom: 12 }}>{asStr(props.url)}</div>
      <div style={{ fontSize: 28, fontWeight: 800, marginBottom: 10 }}>{asStr(props.heading)}</div>
      <div style={{ fontSize: 22, lineHeight: 1.45 }}>{asStr(props.body)}</div>
    </div>
  );
}

export function RadialGauge({ props, theme }: MehulSceneProps): ReactElement {
  const val = asStr(props.displayValue) || asStr(props.value);
  const sub = asStr(props.subtitle);
  return (
    <div style={{ textAlign: "center", color: theme.fg, padding: 24 }}>
      <div style={{ color: theme.muted, fontSize: 20, letterSpacing: 2 }}>
        {asStr(props.title, "SCORE")}
      </div>
      <div style={{ fontSize: 84, fontWeight: 900, color: theme.accent }}>{val}</div>
      {sub ? <div style={{ color: theme.muted, fontSize: 22 }}>{sub}</div> : null}
    </div>
  );
}

export function PodiumCompare({ props, theme }: MehulSceneProps): ReactElement {
  const items = asRecordList(props.items);
  return (
    <div
      style={{
        display: "flex",
        gap: 16,
        alignItems: "flex-end",
        justifyContent: "center",
        padding: 24,
        color: theme.fg,
      }}
    >
      {items.map((item) => {
        const name = asStr(item.name);
        const metric = asStr(item.metric);
        const hi = item.highlighted === true;
        return (
          <div
            key={`pod-${name}-${metric}`}
            style={{
              background: hi ? theme.accent : "#181B24",
              color: hi ? "#0B0B0E" : theme.fg,
              borderRadius: 16,
              padding: "20px 24px",
              textAlign: "center",
              minWidth: 120,
            }}
          >
            <div style={{ fontWeight: 800, fontSize: 22 }}>{name}</div>
            {metric ? (
              <div style={{ fontWeight: 900, fontSize: 30, marginTop: 8 }}>{metric}</div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function IdeWalkthrough({ props, theme }: MehulSceneProps): ReactElement {
  const lines = asRecordList(props.lines);
  return (
    <div
      style={{
        background: "#0E1117",
        border: "2px solid #262B36",
        borderRadius: 18,
        padding: 24,
        fontFamily: theme.fontMono,
        color: "#D1D5DB",
      }}
    >
      {lines.map((line) => {
        const text = asStr(line.text);
        const num = asStr(line.num);
        const hi = line.kind === "highlight";
        return (
          <div
            key={`ide-${num}-${text}`}
            style={{
              padding: "4px 8px",
              background: hi ? `${theme.accent}28` : "transparent",
              color: hi ? "#FFFFFF" : "#D1D5DB",
            }}
          >
            {text}
          </div>
        );
      })}
    </div>
  );
}

export function LinkedVideoCard({ props, theme }: MehulSceneProps): ReactElement {
  return (
    <div
      style={{
        background: "#12141B",
        border: "2px solid #2A2F3C",
        borderRadius: 20,
        padding: 24,
        color: theme.fg,
      }}
    >
      <div style={{ fontWeight: 800, fontSize: 26 }}>▶ {asStr(props.title, "Full video")}</div>
      <div style={{ color: theme.muted, marginTop: 8 }}>
        {asStr(props.ctaLabel, "Full video")} · {asStr(props.duration, "15:00")}
      </div>
    </div>
  );
}

export function KineticHeadline({ props, theme }: MehulSceneProps): ReactElement {
  const lines = Array.isArray(props.lines)
    ? props.lines.filter((l): l is string => typeof l === "string")
    : [];
  return (
    <div
      style={{
        textAlign: "center",
        fontWeight: 900,
        fontSize: 96,
        lineHeight: 0.95,
        color: asStr(props.color, theme.accent),
      }}
    >
      {lines.map((line) => (
        <div key={`kh-${line}`}>{line}</div>
      ))}
    </div>
  );
}

export function FeatureMatrix({ props, theme }: MehulSceneProps): ReactElement {
  const rows = asRecordList(props.rows);
  return (
    <div style={{ background: "#13161E", borderRadius: 16, padding: 20, color: theme.fg }}>
      {rows.map((row) => {
        const label = asStr(row.label);
        return (
          <div
            key={`fm-${label}`}
            style={{
              display: "flex",
              justifyContent: "space-between",
              padding: "8px 0",
              borderBottom: "1px solid #232834",
            }}
          >
            <span style={{ fontWeight: 700 }}>{label}</span>
          </div>
        );
      })}
    </div>
  );
}
