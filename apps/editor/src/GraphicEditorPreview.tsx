import React from "react";
import type { PlayerRef } from "@remotion/player";
import { ADDED_OFFERED, type AddedOffered, type SceneCue } from "@clipyk/core/browser";
import { ADD_TYPE_COPY } from "./graphicEditorModel";
import {
  colHead,
  previewCol,
  previewEmpty,
  previewFrame,
  typeBtn,
  typeBtnActive,
  typeLine,
  typeName,
  typesCol,
} from "./graphicEditorStyles";

export interface GraphicEditorIconProps {
  paths: readonly string[];
  size?: number;
}

export const GraphicEditorIcon: React.FC<GraphicEditorIconProps> = ({ paths, size = 16 }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    aria-hidden="true"
    style={{
      flex: "none",
      stroke: "currentColor",
      fill: "none",
      strokeWidth: size < 14 ? 2.2 : 1.8,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    }}
  >
    {paths.map((d) => (
      <path key={d} d={d} vectorEffect="non-scaling-stroke" />
    ))}
  </svg>
);

export interface GraphicEditorTypeListProps {
  headingId: string;
  selected: AddedOffered | null;
  onSelect: (component: AddedOffered, focusAfter: boolean) => void;
}

function nextTypeForKey(key: string, selected: AddedOffered | null): AddedOffered | null {
  const at = selected === null ? -1 : ADDED_OFFERED.indexOf(selected);
  const up = at === -1 ? ADDED_OFFERED.length - 1 : at - 1;
  const target: Record<string, number> = {
    ArrowDown: at + 1,
    ArrowUp: up,
    Home: 0,
    End: ADDED_OFFERED.length - 1,
  };
  const idx = target[key];
  if (idx === undefined) return null;
  const wrapped = (idx + ADDED_OFFERED.length) % ADDED_OFFERED.length;
  return ADDED_OFFERED[wrapped] ?? null;
}

export const GraphicEditorTypeList: React.FC<GraphicEditorTypeListProps> = ({
  headingId,
  selected,
  onSelect,
}) => (
  <nav style={typesCol} aria-label="Graphic types">
    <div style={colHead} id={headingId}>
      Type
    </div>
    <div
      role="radiogroup"
      aria-labelledby={headingId}
      onKeyDown={(e) => {
        const next = nextTypeForKey(e.key, selected);
        if (next === null) return;
        e.preventDefault();
        onSelect(next, true);
      }}
    >
      {ADDED_OFFERED.map((component, index) => {
        const active = selected === component;
        const copy = ADD_TYPE_COPY[component];
        return (
          <button
            key={component}
            type="button"
            data-testid={`graphic-editor-type-${component}`}
            role="radio"
            aria-checked={active}
            tabIndex={active || (selected === null && index === 0) ? 0 : -1}
            style={{ ...typeBtn, ...(active ? typeBtnActive : {}) }}
            onClick={() => onSelect(component, false)}
          >
            <span style={typeName}>{copy.name}</span>
            <span style={typeLine}>{copy.line}</span>
          </button>
        );
      })}
    </div>
  </nav>
);

export interface GraphicEditorPreviewProps {
  component: AddedOffered | null;
  cue: SceneCue | null;
  playerRef: React.RefObject<PlayerRef>;
  renderPreview?: (args: {
    cue: SceneCue;
    playerRef: React.RefObject<PlayerRef>;
  }) => React.ReactNode;
}

export const GraphicEditorPreview: React.FC<GraphicEditorPreviewProps> = ({
  component,
  cue,
  playerRef,
  renderPreview,
}) => {
  const emptyLabel =
    component === null
      ? "Choose a type to preview it."
      : cue === null
        ? "Fill in the graphic to preview it."
        : null;

  return (
    <section style={previewCol} aria-label="Preview">
      {cue !== null && renderPreview !== undefined ? (
        <div data-testid="graphic-editor-preview" style={previewFrame}>
          {renderPreview({ cue, playerRef })}
        </div>
      ) : (
        <div data-testid="graphic-editor-preview" style={{ ...previewFrame, ...previewEmpty }}>
          {emptyLabel}
        </div>
      )}
    </section>
  );
};
