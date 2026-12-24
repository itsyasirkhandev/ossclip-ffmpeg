import React from "react";
import { z } from "zod/v4";
import { MetricChartProps, type Theme } from "@clipyk/core/browser";
import { pop, useEnter } from "../anim";
import { editStyle, keyByOccurrence, type FittedSceneProps } from "../editable";

function formatCounter(value: number, prefix?: string, suffix?: string): string {
  const rounded = Math.round(value * 100) / 100;
  const formatted = Number.isInteger(rounded)
    ? rounded.toLocaleString("en-US")
    : rounded.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return `${prefix ?? ""}${formatted}${suffix ?? ""}`;
}

const ChartAxisLabel: React.FC<{ x: number; y: number; text: string; theme: Theme }> = ({
  x,
  y,
  text,
  theme,
}) => (
  <text
    x={x}
    y={y}
    textAnchor="middle"
    fill={theme.muted}
    fontSize="16"
    fontWeight="700"
    fontFamily={theme.fontMono}
  >
    {text}
  </text>
);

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
    data.length > 0
      ? Math.max(18, (chartW - padX * 2 - barGap * (data.length - 1)) / data.length)
      : 40;

  const pointCoord = (pos: number, value: number) => ({
    x:
      keyedData.length === 1
        ? chartW / 2
        : padX + (pos / (keyedData.length - 1)) * (chartW - padX * 2),
    y: chartH - 28 - (value / maxVal) * (chartH - 52) * drawEnter,
  });

  const lineCoords = keyedData.map(({ item, key, pos }) => ({
    ...pointCoord(pos, item.value),
    key,
    label: item.label,
  }));

  const currentCounter = (props.counterTarget ?? 0) * drawEnter;

  const cardBoxStyle: React.CSSProperties = {
    ...pop(cardEnter),
    width: "100%",
    backgroundColor: theme.cardBg,
    borderWidth: 2,
    borderStyle: "solid",
    borderColor: theme.cardBorder,
    borderRadius: theme.radiusPx,
    padding: "26px 30px",
    boxShadow: "0 20px 54px rgba(0,0,0,0.45)",
    fontFamily: theme.fontDisplay,
    display: "flex",
    flexDirection: "column",
    gap: 16,
  };

  return (
    <div style={cardBoxStyle}>
      <div
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}
      >
        <div
          data-edit-id="title"
          style={{
            fontSize: 26,
            fontWeight: 800,
            color: theme.muted,
            textTransform: "uppercase",
            letterSpacing: "0.06em",
            minWidth: 0,
            flex: 1,
            overflow: "hidden",
            textOverflow: "ellipsis",
            ...editStyle(edits, "title"),
          }}
        >
          {props.title}
        </div>
        <div
          data-edit-id="counterTarget"
          style={{
            fontSize: 44,
            fontWeight: 900,
            color: theme.accent,
            fontVariantNumeric: "tabular-nums",
            whiteSpace: "nowrap",
            flexShrink: 0,
            ...editStyle(edits, "counterTarget"),
          }}
        >
          {formatCounter(currentCounter, props.counterPrefix, props.counterSuffix)}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${chartW} ${chartH}`}
        style={{ width: "100%", height: "auto", overflow: "visible" }}
      >
        {props.chartType === "line" ? (
          <>
            <polyline
              fill="none"
              stroke={theme.accent}
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={lineCoords.map((c) => `${c.x},${c.y}`).join(" ")}
            />
            {lineCoords.map((c) => (
              <g key={c.key}>
                <circle
                  cx={c.x}
                  cy={c.y}
                  r="7"
                  fill={theme.accent}
                  stroke={theme.cardBg}
                  strokeWidth="3"
                />
                <ChartAxisLabel x={c.x} y={chartH - 4} text={c.label} theme={theme} />
              </g>
            ))}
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
                <ChartAxisLabel x={x + barW / 2} y={chartH - 4} text={item.label} theme={theme} />
              </g>
            );
          })
        )}
      </svg>
    </div>
  );
};
