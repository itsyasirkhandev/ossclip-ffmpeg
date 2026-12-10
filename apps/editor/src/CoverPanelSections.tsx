import React from "react";
import { COVER_MAX_WORDS, COVER_STYLE_IDS, type CoverStyleId } from "@ossclip/core/browser";
import { footNote, ghostBtn, labelStyle, textInput } from "./coverPanelStyles";
import type { headlinePreview } from "./coverPanelUtils";

export const CoverStyleSection: React.FC<{
  style: CoverStyleId;
  onStyleChange: (next: CoverStyleId) => void;
}> = ({ style, onStyleChange }) => (
  <div style={{ marginTop: 14 }}>
    <div style={labelStyle}>Style</div>
    <div style={{ display: "flex", gap: 8 }}>
      {COVER_STYLE_IDS.map((id) => {
        const active = style === id;
        return (
          <button
            key={id}
            type="button"
            data-testid={`cover-style-${id}`}
            onClick={() => onStyleChange(id)}
            style={{
              ...ghostBtn,
              flex: 1,
              borderColor: active ? "#FFE14D" : "#2a2a33",
              color: active ? "#FFE14D" : "#e5e7eb",
            }}
          >
            {id === "banner" ? "Banner box" : "Accent pill"}
          </button>
        );
      })}
    </div>
  </div>
);

export const CoverHeadlineField: React.FC<{
  text: string;
  headline: ReturnType<typeof headlinePreview>;
  onTextChange: (v: string) => void;
}> = ({ text, headline, onTextChange }) => (
  <div style={{ marginTop: 16 }}>
    <label htmlFor="cover-text-input" style={labelStyle}>
      Headline (up to {COVER_MAX_WORDS} words)
    </label>
    <input
      id="cover-text-input"
      data-testid="cover-text-input"
      type="text"
      value={text}
      onChange={(e) => onTextChange(e.target.value)}
      style={textInput}
    />
    {headline.trimmed ? (
      <div data-testid="cover-headline-preview" style={{ ...footNote, marginTop: 6 }}>
        Will render as: “{headline.preview}”
      </div>
    ) : null}
  </div>
);
