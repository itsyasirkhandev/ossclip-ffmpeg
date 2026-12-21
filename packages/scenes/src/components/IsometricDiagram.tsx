import React from "react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { z } from "zod/v4";
import {
  IsometricDiagramSceneProps,
  type IsometricAccent,
  type IsometricNode,
  type IsometricNodeKind,
} from "@clipyk/core/browser";
import type { Theme } from "@clipyk/core/browser";
import type { ElementEdits } from "../editable";

export type IsometricDiagramComponentProps = z.infer<typeof IsometricDiagramSceneProps>;

const ACCENT_HEX: Record<
  IsometricAccent,
  { primary: string; glow: string; soft: string; text: string }
> = {
  teal: { primary: "#2dd4bf", glow: "#5eead4", soft: "#134e4a", text: "#99f6e4" },
  amber: { primary: "#f59e0b", glow: "#fbbf24", soft: "#451a03", text: "#fde68a" },
  coral: { primary: "#f43f5e", glow: "#fb7185", soft: "#4c0519", text: "#fecdd3" },
  slate: { primary: "#94a3b8", glow: "#cbd5e1", soft: "#1e293b", text: "#e2e8f0" },
  blue: { primary: "#4f8df9", glow: "#93c5fd", soft: "#16223c", text: "#dbeafe" },
  red: { primary: "#e05c7a", glow: "#fda4af", soft: "#3a1d28", text: "#ffe4e6" },
};

interface Pt {
  x: number;
  y: number;
}

function projectNode(x: number, y: number, z: number, yaw: number, pitch: number): Pt {
  const rx = x * Math.cos(yaw) - y * Math.sin(yaw);
  const ry = x * Math.sin(yaw) + y * Math.cos(yaw);
  return { x: rx * 176, y: ry * Math.sin(pitch) * 176 - z * 68 * Math.cos(pitch) };
}

function isoOff(dx: number, dy: number, dz: number, yaw: number, pitch: number): Pt {
  const rx = dx * Math.cos(yaw) - dy * Math.sin(yaw);
  const ry = dx * Math.sin(yaw) + dy * Math.cos(yaw);
  return { x: rx, y: ry * Math.sin(pitch) - dz * Math.cos(pitch) };
}

function ptsStr(pts: readonly Pt[]): string {
  return pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

const NODE_ICON_PATHS: Record<IsometricNodeKind, readonly string[]> = {
  server: ["M -8 -7 H 8 V -2 H -8 Z", "M -8 0 H 8 V 5 H -8 Z", "M -5 -4.5 H -4", "M -5 2.5 H -4"],
  laptop: ["M -7 -6 H 7 V 3 H -7 Z", "M -10 6 H 10"],
  docker: [
    "M -7 -5 H -2 V 0 H -7 Z",
    "M -1 -5 H 4 V 0 H -1 Z",
    "M -4 1 H 1 V 6 H -4 Z",
    "M 2 1 H 7 V 6 H 2 Z",
  ],
  browser: ["M -8 -7 H 8 V 6 H -8 Z", "M -8 -3 H 8", "M -5 -5 H -4", "M -2 -5 H -1"],
  mail: ["M -8 -5 H 8 V 6 H -8 Z", "M -8 -5 L 0 1 L 8 -5"],
  database: [
    "M -7 -5 C -7 -8, 7 -8, 7 -5 C 7 -2, -7 -2, -7 -5 Z",
    "M -7 -5 V 5 C -7 8, 7 8, 7 5 V -5",
    "M -7 0 C -7 3, 7 3, 7 0",
  ],
  token: ["M -3 -2 A 4 4 0 1 0 -3 2 A 4 4 0 1 0 -3 -2", "M 1 0 H 9 M 6 0 V 3 M 9 0 V 3"],
  orchestrator: [
    "M 0 -3 A 3 3 0 1 0 0 3 A 3 3 0 1 0 0 -3",
    "M 0 -3 V -8 M 0 3 V 8 M -3 0 H -8 M 3 0 H 8",
  ],
  speaker: ["M -7 -2 H -3 L 3 -6 V 6 L -3 2 H -7 Z", "M 6 -3 C 8 -1, 8 1, 6 3"],
  "server-stack": ["M -8 -7 H 8 V -3 H -8 Z", "M -8 -1 H 8 V 3 H -8 Z", "M -8 5 H 8 V 9 H -8 Z"],
  "decision-model": ["M 0 -8 L 3 -2 L 9 0 L 3 2 L 0 8 L -3 2 L -9 0 L -3 -2 Z"],
  caller: ["M 0 -6 A 4 4 0 1 0 0 2 A 4 4 0 1 0 0 -6", "M -7 8 C -7 3, 7 3, 7 8"],
  "paper-stack": ["M -7 -6 H 7 V 4 H -7 Z", "M -5 -2 H 5", "M -5 1 H 3"],
  chip: ["M -8 -4 H 8 V 4 H -8 Z"],
  globe: [
    "M 0 -8 A 8 8 0 1 0 0 8 A 8 8 0 1 0 0 -8",
    "M -8 0 H 8",
    "M 0 -8 C -4 -4, -4 4, 0 8 C 4 4, 4 -4, 0 -8",
  ],
};

function NodeIconBadge({
  kind,
  customIcon,
  x,
  y,
  accent,
}: {
  kind: IsometricNodeKind;
  customIcon?: IsometricNode["customIcon"];
  x: number;
  y: number;
  accent: { primary: string; glow: string; soft: string };
}) {
  const paths = customIcon?.paths ?? NODE_ICON_PATHS[kind];
  const fillIcon = customIcon?.fill === true;
  return (
    <g transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)})`}>
      <circle cx={0} cy={0} r={14} fill={accent.soft} stroke={accent.glow} strokeWidth={1.6} />
      {paths.map((d) => (
        <path
          key={d}
          d={d}
          fill={fillIcon ? accent.glow : "none"}
          stroke={accent.glow}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </g>
  );
}

function PrismNode({
  node,
  center,
  yaw,
  pitch,
  reveal,
  floatY,
  isActive,
  pulseAlpha,
}: {
  node: IsometricNode;
  center: Pt;
  yaw: number;
  pitch: number;
  reveal: number;
  floatY: number;
  isActive: boolean;
  pulseAlpha: number;
}) {
  const accent = ACCENT_HEX[node.accent];
  const hw = 42;
  const hd = 42;
  const h = 22 * Math.cos(pitch);
  const cy = center.y + (1 - reveal) * 16 + floatY;
  const base = { x: center.x, y: cy };

  const add = (d: Pt): Pt => ({ x: base.x + d.x, y: base.y + d.y });
  const bN = add(isoOff(-hw, -hd, 0, yaw, pitch));
  const bE = add(isoOff(hw, -hd, 0, yaw, pitch));
  const bS = add(isoOff(hw, hd, 0, yaw, pitch));
  const bW = add(isoOff(-hw, hd, 0, yaw, pitch));
  const tN = { x: bN.x, y: bN.y - h };
  const tE = { x: bE.x, y: bE.y - h };
  const tS = { x: bS.x, y: bS.y - h };
  const tW = { x: bW.x, y: bW.y - h };

  const sh = [
    add(isoOff(-hw - 7, -hd - 7, -6, yaw, pitch)),
    add(isoOff(hw + 7, -hd - 7, -6, yaw, pitch)),
    add(isoOff(hw + 7, hd + 7, -6, yaw, pitch)),
    add(isoOff(-hw - 7, hd + 7, -6, yaw, pitch)),
  ];

  return (
    <g opacity={reveal}>
      <polygon points={ptsStr(sh)} fill="#040709" opacity={0.6} />
      {isActive ? (
        <polygon
          points={ptsStr(sh)}
          fill="none"
          stroke={accent.glow}
          strokeWidth={2}
          opacity={pulseAlpha}
        />
      ) : null}
      <polygon
        points={ptsStr([tW, tS, bS, bW])}
        fill="#141b21"
        stroke={isActive ? accent.primary : "#27333e"}
      />
      <polygon
        points={ptsStr([tS, tE, bE, bS])}
        fill="#0e1318"
        stroke={isActive ? accent.primary : "#27333e"}
      />
      <polygon
        points={ptsStr([tN, tE, tS, tW])}
        fill="#1c242c"
        stroke={isActive ? accent.primary : "#27333e"}
      />
      <polyline points={ptsStr([tW, tS, tE])} fill="none" stroke={accent.primary} strokeWidth={2} />
      <NodeIconBadge kind={node.kind} x={base.x} y={base.y - h - 2} accent={accent} />
      <text
        x={base.x}
        y={base.y + hw * Math.sin(pitch) + 20}
        textAnchor="middle"
        fill="#f8fafc"
        fontSize={13.5}
        fontWeight={700}
      >
        {node.label}
      </text>
      {node.sublabel ? (
        <text
          x={base.x}
          y={base.y + hw * Math.sin(pitch) + 36}
          textAnchor="middle"
          fill="#94a3b8"
          fontSize={11}
          fontWeight={500}
        >
          {node.sublabel}
        </text>
      ) : null}
    </g>
  );
}

export const IsometricDiagram: React.FC<{
  props: IsometricDiagramComponentProps;
  theme: Theme;
  widthPx?: number;
  heightPx?: number;
  edits?: ElementEdits;
}> = ({ props, widthPx = 960, heightPx = 540 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const timeSec = frame / Math.max(1, fps);

  const nodes: readonly IsometricNode[] = props.nodes ?? [];
  const edges = props.edges ?? [];
  const stepSec = props.stepDurationSec ?? 1.25;

  const headerEnter = spring({ frame, fps, config: { damping: 24, stiffness: 180 } });
  const yaw = Math.PI / 4 + Math.sin(timeSec * 0.35) * 0.025;
  const pitch = 0.5236 + Math.cos(timeSec * 0.3) * 0.01;
  const zoom = interpolate(frame, [0, Math.max(1, Math.round(fps * 2))], [0.985, 1.01], {
    easing: Easing.out((t) => Easing.cubic(t)),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const projected = nodes.map((node, index) => {
    const center = projectNode(node.x, node.y, node.z, yaw, pitch);
    return {
      node,
      index,
      center,
      depth: node.x * Math.sin(yaw) + node.y * Math.cos(yaw) + node.z * 0.01,
    };
  });

  const xs = projected.map((p) => p.center.x);
  const ys = projected.map((p) => p.center.y);
  const minX = (xs.length ? Math.min(...xs) : -120) - 95;
  const maxX = (xs.length ? Math.max(...xs) : 120) + 95;
  const minY = (ys.length ? Math.min(...ys) : -80) - 85;
  const maxY = (ys.length ? Math.max(...ys) : 80) + 95;
  const vbW = Math.max(260, maxX - minX);
  const vbH = Math.max(200, maxY - minY);

  const byId = new Map(projected.map((p) => [p.node.id, p]));
  const activeStep = Math.floor(timeSec / Math.max(0.2, stepSec));
  const sorted = [...projected].toSorted((a, b) => a.depth - b.depth);
  const pulseAlpha = 0.4 + 0.2 * Math.sin(timeSec * 2.5);

  return (
    <div
      style={{
        width: widthPx,
        height: heightPx,
        background: "radial-gradient(circle at 50% 54%, #11242b 0%, #0b0f12 68%)",
        border: "1px solid #161d22",
        borderRadius: 16,
        padding: `${Math.round(heightPx * 0.06)}px ${Math.round(widthPx * 0.06)}px`,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        color: "#f8fafc",
        fontFamily: "Inter, system-ui, sans-serif",
        overflow: "hidden",
        perspective: 1800,
      }}
    >
      <div
        style={{
          opacity: headerEnter,
          transform: `translateY(${((1 - headerEnter) * 10).toFixed(1)}px)`,
        }}
      >
        {props.eyebrow ? (
          <div
            style={{
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: 1.5,
              color: "#2dd4bf",
              marginBottom: 4,
            }}
          >
            {props.eyebrow.toUpperCase()}
          </div>
        ) : null}
        <div style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.15 }}>{props.title}</div>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          transformStyle: "preserve-3d",
          transform: `rotateX(3deg) scale(${zoom.toFixed(3)})`,
        }}
      >
        <svg
          width="100%"
          height="100%"
          preserveAspectRatio="xMidYMid meet"
          viewBox={`${minX.toFixed(1)} ${minY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`}
        >
          {edges.map((edge, idx) => {
            const from = byId.get(edge.from);
            const to = byId.get(edge.to);
            if (!from || !to) return null;
            const step = Math.max(edge.step, from.node.step, to.node.step);
            const startFrame = Math.round(step * stepSec * fps);
            const reveal =
              step <= 0
                ? 1
                : spring({
                    frame: Math.max(0, frame - startFrame),
                    fps,
                    config: { damping: 24, stiffness: 180 },
                  });
            if (frame < startFrame && step > 0) return null;
            const p0 = { x: from.center.x, y: from.center.y - 18 };
            const p2 = { x: to.center.x, y: to.center.y - 18 };
            const p1 = { x: (p0.x + p2.x) / 2, y: (p0.y + p2.y) / 2 - 34 };
            const accent = ACCENT_HEX[edge.accent];
            const cycle = ((((timeSec - step * stepSec) * 0.45 + idx * 0.19) % 1) + 1) % 1;
            const u = 1 - cycle;
            const px = u * u * p0.x + 2 * u * cycle * p1.x + cycle * cycle * p2.x;
            const py = u * u * p0.y + 2 * u * cycle * p1.y + cycle * cycle * p2.y;
            return (
              <g key={`${edge.from}-${edge.to}`} opacity={reveal}>
                <path
                  d={`M ${p0.x} ${p0.y} Q ${p1.x} ${p1.y} ${p2.x} ${p2.y}`}
                  fill="none"
                  stroke={accent.primary}
                  strokeWidth={2.2}
                  strokeDasharray={edge.dashed ? "6 5" : undefined}
                />
                <circle cx={px} cy={py} r={6} fill={accent.primary} opacity={0.25} />
                <circle
                  cx={px}
                  cy={py}
                  r={3}
                  fill={accent.glow}
                  stroke="#f8fafc"
                  strokeWidth={0.8}
                />
              </g>
            );
          })}

          {sorted.map(({ node, index, center }) => {
            const startFrame = Math.round(node.step * stepSec * fps);
            const reveal =
              node.step <= 0
                ? 1
                : frame < startFrame
                  ? 0
                  : spring({
                      frame: frame - startFrame,
                      fps,
                      config: { damping: 20, stiffness: 170 },
                    });
            const floatY = reveal > 0.2 ? Math.sin(timeSec * 1.1 + index * 1.15) * 1.2 * reveal : 0;
            return (
              <PrismNode
                key={node.id}
                node={node}
                center={center}
                yaw={yaw}
                pitch={pitch}
                reveal={reveal}
                floatY={floatY}
                isActive={node.step === activeStep && reveal > 0.4}
                pulseAlpha={pulseAlpha}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
};
