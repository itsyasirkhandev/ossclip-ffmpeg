import React, { type ReactNode } from "react";
import { Box, Text, type Key } from "ink";
import { TUI_COLORS } from "./theme";

export interface TuiPanelProps {
  title: string;
  subtitle: string;
  footer: string;
  children: ReactNode;
}

export function TuiPanel({ title, subtitle, footer, children }: TuiPanelProps) {
  return (
    <Box flexDirection="column" paddingY={1}>
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor={TUI_COLORS.accent}
        paddingX={2}
        paddingY={1}
      >
        <Box justifyContent="space-between" flexWrap="wrap" marginBottom={1}>
          <Box flexShrink={0} marginRight={2}>
            <Text bold color={TUI_COLORS.accent}>
              {title}
            </Text>
          </Box>
          <Box flexShrink={1}>
            <Text color={TUI_COLORS.muted} wrap="truncate-end">
              {subtitle}
            </Text>
          </Box>
        </Box>
        {children}
        <Box marginTop={1} flexWrap="wrap">
          <Text color={TUI_COLORS.muted}>{footer}</Text>
        </Box>
      </Box>
    </Box>
  );
}

/** Return -1 for up/k, +1 for down/j, or 0 otherwise (ignoring Ctrl/Meta combos). */
export function navDelta(input: string, key: Key): -1 | 0 | 1 {
  const plain = !key.ctrl && !key.meta;
  if (key.upArrow || (plain && input === "k")) return -1;
  if (key.downArrow || (plain && input === "j")) return 1;
  return 0;
}

/** True when Ctrl+C or Escape is pressed (optionally also plain `q`). */
export function isCancelKey(input: string, key: Key, allowQuitChar = false): boolean {
  if (key.escape) return true;
  if (key.ctrl && input === "c") return true;
  return allowQuitChar && !key.ctrl && !key.meta && input === "q";
}
