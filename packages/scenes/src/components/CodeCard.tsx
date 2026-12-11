import React from "react";
import { z } from "zod/v4";
import { CodeCardProps, type Theme } from "@ossclip/core/browser";
import { pop, rise, staggerFrames, useEnter } from "../anim";
import { editStyle, keyByOccurrence, type ElementEdits, type FittedSceneProps } from "../editable";

type LineKind = z.infer<typeof CodeCardProps>["lines"][number]["kind"];
type CodeLine = z.infer<typeof CodeCardProps>["lines"][number];

const LINE_STYLE: Record<LineKind, (theme: Theme) => { bg: string; color: string }> = {
  plain: (t) => ({ bg: "transparent", color: t.fg }),
  added: (t) => ({ bg: "rgba(95, 191, 119, 0.14)", color: t.success }),
  removed: (t) => ({ bg: "rgba(255, 92, 92, 0.14)", color: t.danger }),
  highlight: (t) => ({ bg: "rgba(255, 225, 77, 0.14)", color: t.accent }),
};

const CodeLineRow: React.FC<{
  line: CodeLine;
  index: number;
  theme: Theme;
  edits?: ElementEdits;
}> = ({ line, index, theme, edits }) => {
  const lineEnter = useEnter(staggerFrames(index, 3));
  const editId = `line-${index}`;
  const style = LINE_STYLE[line.kind ?? "plain"](theme);
  return (
    <div
      data-edit-id={editId}
      style={{
        ...rise(lineEnter, 10),
        background: style.bg,
        color: style.color,
        padding: "10px 14px",
        borderRadius: 10,
        fontSize: 26,
        fontWeight: 600,
        lineHeight: 1.25,
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
        ...editStyle(edits, editId),
      }}
    >
      {line.text}
    </div>
  );
};

export const CodeCard: React.FC<FittedSceneProps<z.infer<typeof CodeCardProps>>> = ({
  props,
  theme,
  edits,
}) => {
  const cardEnter = useEnter(0);
  const keyedLines = keyByOccurrence(props.lines ?? [], (l) => `${l.kind ?? "plain"}:${l.text}`);
  const hasHeader = Boolean(props.title || props.language);

  return (
    <div
      style={{
        ...pop(cardEnter),
        width: "100%",
        background: theme.cardBg,
        border: `2px solid ${theme.cardBorder}`,
        borderRadius: theme.radiusPx,
        padding: "24px 30px",
        boxShadow: "0 22px 60px rgba(0,0,0,0.5)",
        fontFamily: theme.fontMono,
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      {hasHeader ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
            paddingBottom: 12,
            borderBottom: `1px solid ${theme.cardBorder}`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ width: 12, height: 12, borderRadius: "50%", background: "#FF5F56" }} />
            <span style={{ width: 12, height: 12, borderRadius: "50%", background: "#FFBD2E" }} />
            <span style={{ width: 12, height: 12, borderRadius: "50%", background: "#27C93F" }} />
            {props.title ? (
              <span
                data-edit-id="title"
                style={{
                  marginLeft: 8,
                  fontSize: 22,
                  fontWeight: 700,
                  color: theme.fg,
                  whiteSpace: "nowrap",
                  ...editStyle(edits, "title"),
                }}
              >
                {props.title}
              </span>
            ) : null}
          </div>
          {props.language ? (
            <span
              data-edit-id="language"
              style={{
                fontSize: 18,
                fontWeight: 800,
                color: theme.accent,
                textTransform: "uppercase",
                letterSpacing: "0.08em",
                ...editStyle(edits, "language"),
              }}
            >
              {props.language}
            </span>
          ) : null}
        </div>
      ) : null}

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {keyedLines.map(({ item: line, key, pos }) => (
          <CodeLineRow
            key={key}
            line={line}
            index={pos}
            theme={theme}
            edits={edits}
          />
        ))}
      </div>
    </div>
  );
};
