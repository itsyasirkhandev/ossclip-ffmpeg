import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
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
  position: "absolute",
  left: 0,
  right: 0,
  zIndex: "var(--z-menu)",
  padding: 4,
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

function popoverPlacementStyle(flip: boolean, isOpen: boolean): React.CSSProperties {
  const anchor = flip ? { bottom: "calc(100% + 4px)" } : { top: "calc(100% + 4px)" };
  return {
    ...popover,
    ...anchor,
    transformOrigin: flip ? "bottom left" : "top left",
    display: isOpen ? "block" : "none",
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
  const [flip, setFlip] = useState(false);

  const items = useMemo<FontOption[]>(() => filterFontOptions(value, current, query), [current, query, value]);

  const {
    isOpen,
    highlightedIndex,
    inputValue,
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

  useLayoutEffect(() => {
    if (!isOpen) return;
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom;
    setFlip(below < MENU_MAX_HEIGHT + 8 && rect.top > below);
  }, [isOpen]);

  return (
    <div style={field}>
      <span style={fieldLabel}>{label}</span>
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
        <div style={popoverPlacementStyle(flip, isOpen)}>
          <ul {...getMenuProps()} className="ossclip-scroll-list" style={list}>
            {isOpen
              ? items.map((item, index) => (
                  <li
                    key={item.name}
                    {...getItemProps({ item, index })}
                    className="ossclip-menu-item"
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
