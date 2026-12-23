import React, { useMemo, useRef, useState } from "react";
import {
  computePopoverPosition,
  MANUAL_POPOVER_ATTR,
  topLayerPopoverStyle,
  usePopoverMeasure,
  type PopoverPositionResult,
} from "./popoverPosition";
import { useCombobox } from "downshift";
import { FONT_OPTIONS, fontLabelFor, type FontOption, optionFor } from "./fontComboboxUtils";

const field: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  position: "relative",
};
const fieldLabel: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "#9A9AA3",
};
const inputWrap: React.CSSProperties = { position: "relative", display: "flex" };
const input: React.CSSProperties = {
  fontFamily: "var(--font-sans)",
  fontSize: 13,
  background: "var(--bg-input)",
  border: "1px solid var(--border-default)",
  borderRadius: 6,
  color: "#fff",
  padding: "6px 26px 6px 8px",
  width: "100%",
};
const caret: React.CSSProperties = {
  position: "absolute",
  right: 9,
  top: "50%",
  transform: "translateY(-50%)",
  fontSize: 10,
  color: "var(--text-faint)",
  pointerEvents: "none",
  userSelect: "none",
};
const popover: React.CSSProperties = {
  zIndex: "var(--z-menu)",
  padding: 4,
  boxSizing: "border-box",
  background: "var(--bg-elevated)",
  border: "1px solid var(--border-default)",
  borderRadius: 6,
  boxShadow: "var(--shadow-menu)",
};
const MENU_MAX_HEIGHT = 260;
const list: React.CSSProperties = {
  margin: 0,
  padding: 0,
  listStyle: "none",
  maxHeight: MENU_MAX_HEIGHT,
  overflowY: "auto",
  overscrollBehavior: "contain",
};
const itemRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
};
const itemActive: React.CSSProperties = { background: "#22222c" };
const check: React.CSSProperties = {
  marginLeft: "auto",
  fontSize: 11,
  color: "var(--text-muted)",
  userSelect: "none",
};
const noMatch: React.CSSProperties = {
  fontSize: 12,
  color: "var(--text-muted)",
  padding: "8px 10px",
};

function isArrowOpenKey(isOpen: boolean, key: string): boolean {
  if (isOpen) return false;
  return key === "ArrowDown" || key === "ArrowUp";
}

function isImeComposing(e: React.KeyboardEvent): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

function isUnselectedOpenEnter(
  e: React.KeyboardEvent,
  isOpen: boolean,
  highlightedIndex: number,
): boolean {
  if (e.key !== "Enter" || isImeComposing(e)) return false;
  return isOpen && highlightedIndex < 0;
}

function shouldRestoreDisplayOnKey(
  e: React.KeyboardEvent,
  isOpen: boolean,
  highlightedIndex: number,
): boolean {
  if (e.key === "Escape") return true;
  return isUnselectedOpenEnter(e, isOpen, highlightedIndex);
}

function filterFontOptions(value: string, current: FontOption, query: string): FontOption[] {
  const all: FontOption[] = optionFor(value) ? [...FONT_OPTIONS] : [current, ...FONT_OPTIONS];
  const q = query.trim().toLowerCase();
  return q === "" ? all : all.filter((o) => o.name.toLowerCase().includes(q));
}

function popoverPlacementStyle(
  pos: PopoverPositionResult | null,
  anchorWidth: number,
  isOpen: boolean,
): React.CSSProperties {
  const base = topLayerPopoverStyle(pos, popover);
  return {
    ...base,
    width: pos ? Math.min(anchorWidth, pos.maxWidth) : anchorWidth || undefined,
    display: isOpen ? "block" : "none",
    visibility: isOpen && pos ? "visible" : "hidden",
  };
}

export const FontCombobox: React.FC<{
  label: string;
  value: string;
  onCommit: (stack: string) => void;
  testId: string;
}> = ({ label, value, onCommit, testId }) => {
  const display = fontLabelFor(value);
  const current = useMemo<FontOption>(
    () => optionFor(value) ?? { name: value, stack: value },
    [value],
  );
  const [query, setQuery] = useState("");

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [anchorWidth, setAnchorWidth] = useState(0);
  const [listMaxHeight, setListMaxHeight] = useState(MENU_MAX_HEIGHT);

  const items = useMemo<FontOption[]>(
    () => filterFontOptions(value, current, query),
    [current, query, value],
  );

  const {
    isOpen,
    highlightedIndex,
    inputValue,
    getLabelProps,
    getInputProps,
    getMenuProps,
    getItemProps,
    setInputValue,
  } = useCombobox<FontOption>({
    items,
    selectedItem: current,
    itemToString: (item) => (item ? item.name : ""),
    defaultInputValue: display,
    stateReducer: (state, { type, changes }) => {
      if (type === useCombobox.stateChangeTypes.InputKeyDownEscape && !state.isOpen) return state;
      return { ...state, ...changes };
    },
    onSelectedItemChange: ({ selectedItem }) => {
      if (selectedItem) onCommit(selectedItem.stack);
    },
    onStateChange: (changes) => {
      if (changes.isOpen === false) setQuery("");
    },
  });

  const pos = usePopoverMeasure(
    popoverRef,
    {
      open: isOpen,
      topLayer: true,
      listenScroll: true,
      measure: (popoverEl) => {
        const rect = wrapRef.current?.getBoundingClientRect();
        if (!rect) return null;
        const next = computePopoverPosition({
          anchor: rect,
          popover: {
            width: rect.width,
            height: Math.min(MENU_MAX_HEIGHT + 12, popoverEl.scrollHeight || MENU_MAX_HEIGHT + 12),
          },
          viewport: { width: window.innerWidth, height: window.innerHeight },
          gap: 4,
        });
        const availableHeight =
          next.placement === "above"
            ? rect.top - 12
            : next.placement === "below"
              ? window.innerHeight - rect.bottom - 12
              : next.maxHeight;
        setAnchorWidth(Math.round(rect.width));
        setListMaxHeight(Math.max(80, Math.min(MENU_MAX_HEIGHT, Math.floor(availableHeight - 10))));
        return next;
      },
    },
    [items.length, anchorWidth],
  );

  return (
    <div style={field}>
      <label {...getLabelProps({ style: fieldLabel })}>{label}</label>
      <div ref={wrapRef} style={inputWrap}>
        <input
          {...getInputProps({
            style: input,
            placeholder: "Search fonts…",
            onChange: (e) => {
              if (e.target instanceof HTMLInputElement) setQuery(e.target.value);
            },
            onClick: () => setInputValue(isOpen ? display : ""),
            onKeyDown: (e) => {
              if (isArrowOpenKey(isOpen, e.key)) setInputValue("");
              if (shouldRestoreDisplayOnKey(e, isOpen, highlightedIndex)) setInputValue(display);
            },
            onBlur: () => setInputValue(display),
          })}
          data-testid={testId}
        />
        <span style={caret} aria-hidden="true">
          ▾
        </span>
        <div
          ref={popoverRef}
          {...MANUAL_POPOVER_ATTR}
          className="clipyk-popover clipyk-top-popover"
          style={popoverPlacementStyle(pos, anchorWidth, isOpen)}
        >
          <ul
            {...getMenuProps()}
            className="clipyk-scroll-list"
            style={{ ...list, maxHeight: listMaxHeight }}
          >
            {isOpen
              ? items.map((item, index) => (
                  <li
                    key={item.name}
                    {...getItemProps({ item, index })}
                    className="clipyk-menu-item"
                    style={{
                      ...itemRow,
                      ...(highlightedIndex === index ? itemActive : null),
                    }}
                  >
                    <span style={{ fontFamily: item.stack }}>{item.name}</span>
                    {item === current ? (
                      <span style={check} aria-hidden="true">
                        ✓
                      </span>
                    ) : null}
                  </li>
                ))
              : null}
          </ul>
          {isOpen && items.length === 0 ? (
            <div style={noMatch}>No match for &quot;{inputValue}&quot;. Try fewer letters.</div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
