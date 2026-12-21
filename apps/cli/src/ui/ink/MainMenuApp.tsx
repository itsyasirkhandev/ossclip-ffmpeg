import React, { useState } from "react";
import { Box, Text, useInput, type Key } from "ink";
import { runInkPrompt, TUI_COLORS } from "./theme";
import { isCancelKey, navDelta, TuiPanel } from "./TuiPanel";

export type MainMenuChoice =
  | "produce"
  | "combine"
  | "edit"
  | "analyze"
  | "publish"
  | "setup"
  | "doctor";

interface MenuItem {
  readonly value: MainMenuChoice;
  readonly key: string;
  readonly label: string;
  readonly hint: string;
}

const MENU_ITEMS: readonly MenuItem[] = [
  {
    value: "produce",
    key: "1",
    label: "Produce a video",
    hint: "Cut silence, add captions, frame, and render",
  },
  {
    value: "combine",
    key: "2",
    label: "Combine / sync audio & produce",
    hint: "Merge or GCC-PHAT sync external audio, then produce",
  },
  {
    value: "edit",
    key: "3",
    label: "Edit a produced project",
    hint: "Pick from recent runs and open the web editor",
  },
  {
    value: "analyze",
    key: "4",
    label: "Export NLE markers / cut-clip",
    hint: "Export FCPXML, Premiere, Resolve EDL, or cut-clip",
  },
  {
    value: "publish",
    key: "5",
    label: "Publish a rendered project",
    hint: "Push finished video to social accounts via Postiz",
  },
  {
    value: "setup",
    key: "6",
    label: "Set up your install",
    hint: "Install or verify FFmpeg, Whisper, and models",
  },
  {
    value: "doctor",
    key: "7",
    label: "Check what's missing",
    hint: "Run environment diagnostics",
  },
];

interface MainMenuViewProps {
  onSelect: (choice: MainMenuChoice) => void;
  onCancel: () => void;
}

function directChoice(input: string, key: Key): MainMenuChoice | null {
  if (key.ctrl || key.meta) return null;
  const match = MENU_ITEMS.find((item) => item.key === input);
  return match ? match.value : null;
}

function handleMenuInput(args: {
  input: string;
  key: Key;
  cursor: number;
  onMove: (delta: -1 | 1) => void;
  onSelect: (choice: MainMenuChoice) => void;
  onCancel: () => void;
}): void {
  const { input, key, cursor, onMove, onSelect, onCancel } = args;
  if (isCancelKey(input, key, true)) {
    onCancel();
    return;
  }
  const delta = navDelta(input, key);
  if (delta !== 0) {
    onMove(delta);
    return;
  }
  const picked = key.return ? (MENU_ITEMS[cursor]?.value ?? null) : directChoice(input, key);
  if (picked) onSelect(picked);
}

function MenuRow({ item, active }: { item: MenuItem; active: boolean }) {
  return (
    <Box flexDirection="row" flexWrap="wrap">
      <Box flexShrink={0}>
        <Text color={active ? TUI_COLORS.accent : TUI_COLORS.muted} bold={active}>
          {active ? "▸ " : "  "}
        </Text>
        <Text color={active ? TUI_COLORS.highlight : TUI_COLORS.muted}>[{item.key}] </Text>
        <Text bold={active} color={active ? TUI_COLORS.text : TUI_COLORS.muted}>
          {item.label}
        </Text>
      </Box>
      <Box flexShrink={1}>
        <Text color={TUI_COLORS.muted} wrap="truncate-end">
          {"  "}
          {item.hint}
        </Text>
      </Box>
    </Box>
  );
}

function MainMenuView({ onSelect, onCancel }: MainMenuViewProps) {
  const [cursor, setCursor] = useState(0);

  useInput((input, key) => {
    handleMenuInput({
      input,
      key,
      cursor,
      onMove: (delta) =>
        setCursor((prev) => (prev + delta + MENU_ITEMS.length) % MENU_ITEMS.length),
      onSelect,
      onCancel,
    });
  });

  return (
    <TuiPanel
      title="clipyk"
      subtitle="Local-first video producer"
      footer="↑/↓ move · 1–7 quick pick · Enter confirm · Esc quit"
    >
      <Box marginBottom={1}>
        <Text bold color={TUI_COLORS.text}>
          What do you want to do?
        </Text>
      </Box>
      <Box flexDirection="column">
        {MENU_ITEMS.map((item, idx) => (
          <MenuRow key={item.value} item={item} active={idx === cursor} />
        ))}
      </Box>
    </TuiPanel>
  );
}

/** Run the interactive Ink main menu and resolve with the user's choice, or null on cancel. */
export function runMainMenuInk(): Promise<MainMenuChoice | null> {
  return runInkPrompt(({ onDone, onCancel }) => (
    <MainMenuView onSelect={onDone} onCancel={onCancel} />
  ));
}
