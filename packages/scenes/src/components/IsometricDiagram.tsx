import React from "react";
import { z } from "zod/v4";
import { IsometricDiagramSceneProps, type IsometricNode } from "@ossclip/core/browser";
import type { Theme } from "@ossclip/core/browser";
import type { ElementEdits } from "../editable";

export type IsometricDiagramComponentProps = z.infer<typeof IsometricDiagramSceneProps>;

export const IsometricDiagram: React.FC<{
  props: IsometricDiagramComponentProps;
  theme: Theme;
  widthPx?: number;
  heightPx?: number;
  edits?: ElementEdits;
}> = ({
  props,
  widthPx = 960,
  heightPx = 540,
}) => {
  const nodes: readonly IsometricNode[] = props.nodes ?? [];
  const edges = props.edges ?? [];
  const padX = Math.round(widthPx * 0.08);
  const padY = Math.round(heightPx * 0.08);

  return (
    <div
      style={{
        width: widthPx,
        height: heightPx,
        background: "#0b0f12",
        border: "1px solid #1e293b",
        borderRadius: 16,
        padding: `${padY}px ${padX}px`,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        color: "#f8fafc",
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      <div>
        {props.eyebrow ? (
          <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: 1.5, color: "#2dd4bf", marginBottom: 6 }}>
            {props.eyebrow}
          </div>
        ) : null}
        <div style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.15 }}>{props.title}</div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "center" }}>
        {nodes.map((node, idx) => (
          <React.Fragment key={node.id}>
            <div
              style={{
                background: "#131a20",
                border: `1.5px solid ${node.accent === "amber" ? "#f59e0b" : node.accent === "coral" ? "#f43f5e" : "#2dd4bf"}`,
                borderRadius: 10,
                padding: "12px 16px",
                minWidth: 110,
                textAlign: "center",
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 700 }}>{node.label}</div>
              {node.sublabel ? (
                <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>{node.sublabel}</div>
              ) : null}
            </div>
            {idx < nodes.length - 1 && edges.length > 0 ? (
              <span style={{ color: "#2dd4bf", fontWeight: 700 }}>→</span>
            ) : null}
          </React.Fragment>
        ))}
      </div>
      <div style={{ fontSize: 11, color: "#64748b" }}>
        3D isometric animation renders at export ({nodes.length} nodes · {edges.length} edges)
      </div>
    </div>
  );
};
