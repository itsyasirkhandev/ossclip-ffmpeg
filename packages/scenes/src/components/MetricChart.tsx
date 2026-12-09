import React from "react";
import { z } from "zod/v4";
import { MetricChartProps } from "@ossclip/core/browser";
import { pop, useEnter } from "../anim";
import { editStyle, keyByOccurrence, type FittedSceneProps } from "../editable";

function formatCounter(value: number, prefix?: string, suffix?: string): string {
  const formatted = Math.round(value).toLocaleString("en-US");
  return `${prefix ?? ""}${formatted}${suffix ?? ""}`;
}

export const MetricChart: React.FC<FittedSceneProps<z.infer<typeof MetricChartProps>>> = ({
  props,
  theme,
  edits,
}) => {
  const cardEnter = useEnter(0);
  const drawEnter = useEnter(4);
  const data = props.data ?? [];
  const maxVal = Math.max(1, ...data.map((d) => d.value));
  const keyedData = keyByOccurrence(data, (d) => d.label);

  const chartW = 540;
  const chartH = 180;
  const padX = 24;
  const barGap = 16;
  const barW =
    data.length > 0 ? Math.max(18, (chartW - padX * 2 - barGap * (data.length - 1)) / data.length) : 40;

  const linePoints = keyedData
    .map(({ item, pos }) => {
      const x =
        keyedData.length === 1
          ? chartW / 2
          : padX + (pos / (keyedData.length - 1)) * (chartW - padX * 2);
      const y = chartH - 28 - ((item.value / maxVal) * (chartH - 52) * drawEnter);
      return `${x},${y}`;
    })
    .join(" ");

  const currentCounter = (props.counterTarget ?? 0) * drawEnter;

  return (
    <div
      style={{
        ...pop(cardEnter),
        width: "100%",
        background: theme.cardBg,
        border: `2px solid ${theme.cardBorder}`,
        borderRadius: theme.radiusPx,
        padding: "28px 32px",
        boxShadow: "0 22px 60px rgba(0,0,0,0.48)",
        fontFamily: theme.fontDisplay,
        display: "flex",
        flexDirection: "column",
        gap: 18,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 16 }}>
        <div
          data-edit-id="title"
          style={{
            fontSize: 28,
            fontWeight: 800,
            color: theme.muted,
            textTransform: "uppercase",
            letterSpacing: "0.06em",
            ...editStyle(edits, "title"),
          }}
        >
          {props.title}
        </div>
        <div
          data-edit-id="counter"
          style={{
            fontSize: 48,
            fontWeight: 900,
            color: theme.accent,
            fontVariantNumeric: "tabular-nums",
            ...editStyle(edits, "counter"),
          }}
        >
          {formatCounter(currentCounter, props.counterPrefix, props.counterSuffix)}
        </div>
      </div>

      <svg viewBox={`0 0 ${chartW} ${chartH}`} style={{ width: "100%", height: "auto", overflow: "visible" }}>
        {props.chartType === "line" ? (
          <>
            <polyline
              fill="none"
              stroke={theme.accent}
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={linePoints}
            />
            {keyedData.map(({ item, key, pos }) => {
              const x =
                keyedData.length === 1
                  ? chartW / 2
                  : padX + (pos / (keyedData.length - 1)) * (chartW - padX * 2);
              const y = chartH - 28 - ((item.value / maxVal) * (chartH - 52) * drawEnter);
              return (
                <g key={key}>
                  <circle cx={x} cy={y} r="7" fill={theme.accent} stroke={theme.cardBg} strokeWidth="3" />
                  <text
                    x={x}
                    y={chartH - 4}
                    textAnchor="middle"
                    fill={theme.muted}
                    fontSize="16"
                    fontWeight="700"
                    fontFamily={theme.fontMono}
                  >
                    {item.label}
                  </text>
                </g>
              );
            })}
          </>
        ) : (
          keyedData.map(({ item, key, pos }) => {
            const x = padX + pos * (barW + barGap);
            const h = Math.max(4, (item.value / maxVal) * (chartH - 52) * drawEnter);
            const y = chartH - 28 - h;
            const isLast = pos === keyedData.length - 1;
            return (
              <g key={key}>
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx="8"
                  fill={isLast ? theme.accent : "rgba(255,255,255,0.22)"}
                />
                <text
                  x={x + barW / 2}
                  y={chartH - 4}
                  textAnchor="middle"
                  fill={theme.muted}
                  fontSize="16"
                  fontWeight="700"
                  fontFamily={theme.fontMono}
                >
                  {item.label}
                </text>
              </g>
            );
          })
        )}
      </svg>
    </div>
  );
};
