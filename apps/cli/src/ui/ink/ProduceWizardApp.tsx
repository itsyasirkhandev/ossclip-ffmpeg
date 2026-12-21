import { basename } from "node:path";
import React, { useReducer } from "react";
import { Box, Text, useInput, useStdout, type Key } from "ink";
import type { ResolutionChoice } from "@clipyk/core";
import type { ProduceAnswers } from "../../interactive/produce-argv";
import type { ExtraOption } from "../../interactive/produce-wizard-options";
import { cursorLineAndCol, intentActionFromKey, wrapIntentLines } from "./intent-editor";
import {
  ASPECT_OPTIONS,
  buildWizardSelection,
  CLEANUP_OPTIONS,
  createInitialWizardState,
  extrasOptionsForState,
  footerHintForStep,
  GRAPHICS_OPTIONS,
  RESOLUTION_OPTIONS,
  REVIEW_OPTIONS,
  STEP_LABELS,
  stepListLength,
  wizardReducer,
  type OptionItem,
  type ProduceWizardSelection,
  type StepKind,
  type WizardAction,
  type WizardState,
} from "./produce-wizard-state";
import { runInkPrompt, TUI_COLORS } from "./theme";
import { navDelta, TuiPanel } from "./TuiPanel";

export type { ProduceWizardSelection };

export interface ProduceWizardViewProps {
  inputPath: string;
  outPath?: string;
  initialResolution?: ResolutionChoice;
  initialIntent?: string;
  sourceIsLandscape?: boolean;
  watermarkFromConfig?: boolean;
  onComplete: (selection: ProduceWizardSelection) => void;
  onCancel: () => void;
}

const EXTRAS_WINDOW = 8;
const INTENT_VISIBLE_LINES = 8;
const PANEL_HORIZONTAL_CHROME = 10;

function intentMaxWidth(columns: number | undefined): number {
  return Math.max(20, (columns ?? 80) - PANEL_HORIZONTAL_CHROME);
}

function stepDisplayIndex(step: StepKind): number {
  const effective = step === "intent" ? "graphics" : step;
  const idx = STEP_LABELS.findIndex((s) => s.kind === effective);
  return idx >= 0 ? idx : 0;
}

function StepBreadcrumb({ step }: { step: StepKind }) {
  const activeIdx = stepDisplayIndex(step);
  return (
    <Box marginBottom={1}>
      <Text>
        {STEP_LABELS.map((item, idx) => {
          const done = idx < activeIdx;
          const current = idx === activeIdx;
          const color = current ? TUI_COLORS.accent : done ? TUI_COLORS.success : TUI_COLORS.muted;
          return (
            <Text key={item.kind}>
              {idx > 0 ? <Text color={TUI_COLORS.muted}> › </Text> : null}
              <Text bold={current} color={color}>
                {done ? `✓ ${item.label}` : item.label}
              </Text>
            </Text>
          );
        })}
      </Text>
    </Box>
  );
}

function formatResolutionBadge(resolution: ResolutionChoice): string {
  return resolution === "auto" ? "auto" : `${resolution}p`;
}

function SummaryStrip(props: {
  inputName: string;
  outName: string;
  aspect: ProduceAnswers["aspect"];
  resolution: ResolutionChoice;
  cleanup: ProduceAnswers["cleanup"];
  graphics: boolean;
  extrasCount: number;
}) {
  return (
    <Box
      borderStyle="single"
      borderColor={TUI_COLORS.muted}
      paddingX={1}
      marginBottom={1}
      flexDirection="column"
    >
      <Box justifyContent="space-between" flexWrap="wrap">
        <Box flexShrink={1} marginRight={2}>
          <Text color={TUI_COLORS.muted} wrap="truncate-middle">
            In: <Text color={TUI_COLORS.text}>{props.inputName}</Text>
          </Text>
        </Box>
        <Box flexShrink={1}>
          <Text color={TUI_COLORS.muted} wrap="truncate-middle">
            Out: <Text color={TUI_COLORS.text}>{props.outName}</Text>
          </Text>
        </Box>
      </Box>
      <Box flexWrap="wrap">
        <Text color={TUI_COLORS.muted}>
          {props.aspect} · {formatResolutionBadge(props.resolution)} · cut:{props.cleanup} ·
          graphics:
          {props.graphics ? "on" : "off"} · extras:{props.extrasCount}
        </Text>
      </Box>
    </Box>
  );
}

function ChoiceList<T extends string>({
  title,
  options,
  cursor,
}: {
  title: string;
  options: readonly OptionItem<T>[];
  cursor: number;
}) {
  return (
    <Box flexDirection="column">
      <Box marginBottom={1}>
        <Text bold color={TUI_COLORS.text}>
          {title}
        </Text>
      </Box>
      {options.map((opt, idx) => {
        const active = idx === cursor;
        return (
          <Box key={opt.value} flexWrap="wrap">
            <Box flexShrink={0}>
              <Text bold={active} color={active ? TUI_COLORS.accent : TUI_COLORS.muted}>
                {active ? "▸ " : "  "}
                {opt.label}
              </Text>
            </Box>
            {opt.hint ? (
              <Box flexShrink={1}>
                <Text color={TUI_COLORS.muted} wrap="truncate-end">
                  {"  "}
                  {opt.hint}
                </Text>
              </Box>
            ) : null}
          </Box>
        );
      })}
    </Box>
  );
}

function ExtraOptionRow({
  opt,
  active,
  checked,
  showHeader,
  isFirst,
}: {
  opt: ExtraOption;
  active: boolean;
  checked: boolean;
  showHeader: boolean;
  isFirst: boolean;
}) {
  const pointerColor = active ? TUI_COLORS.accent : TUI_COLORS.muted;
  const checkColor = checked ? TUI_COLORS.success : TUI_COLORS.muted;
  const labelColor = active ? TUI_COLORS.text : TUI_COLORS.muted;
  return (
    <Box flexDirection="column">
      {showHeader ? (
        <Box marginTop={isFirst ? 0 : 1}>
          <Text color={TUI_COLORS.muted} bold>
            {opt.category}
          </Text>
        </Box>
      ) : null}
      <Box flexWrap="wrap">
        <Box flexShrink={0}>
          <Text color={pointerColor}>{active ? "▸ " : "  "}</Text>
          <Text color={checkColor} bold={checked}>
            {checked ? "[✓] " : "[ ] "}
          </Text>
          <Text bold={active} color={labelColor}>
            {opt.label}
          </Text>
        </Box>
        <Box flexShrink={1}>
          <Text color={TUI_COLORS.muted} wrap="truncate-end">
            {"  "}
            {opt.hint}
          </Text>
        </Box>
      </Box>
    </Box>
  );
}

function ExtrasMultiSelect({
  options,
  cursor,
  selected,
}: {
  options: readonly ExtraOption[];
  cursor: number;
  selected: ReadonlySet<string>;
}) {
  const maxStart = Math.max(0, options.length - EXTRAS_WINDOW);
  const windowStart = Math.min(maxStart, Math.max(0, cursor - Math.floor(EXTRAS_WINDOW / 2)));
  const visible = options.slice(windowStart, windowStart + EXTRAS_WINDOW);
  const below = Math.max(0, options.length - (windowStart + visible.length));
  const activeCategory = options[cursor]?.category;

  return (
    <Box flexDirection="column">
      <Box justifyContent="space-between" marginBottom={1}>
        <Text bold color={TUI_COLORS.text}>
          Extras and polish
          {activeCategory ? (
            <Text color={TUI_COLORS.accent} bold={false}>
              {" "}
              · {activeCategory}
            </Text>
          ) : null}
        </Text>
        <Text color={TUI_COLORS.highlight}>{selected.size} selected</Text>
      </Box>
      {windowStart > 0 && <Text color={TUI_COLORS.muted}> ↑ {windowStart} more above</Text>}
      {visible.map((opt, offset) => {
        const prevCategory = offset > 0 ? visible[offset - 1]?.category : undefined;
        return (
          <ExtraOptionRow
            key={opt.value}
            opt={opt}
            active={windowStart + offset === cursor}
            checked={selected.has(opt.value)}
            showHeader={offset === 0 || opt.category !== prevCategory}
            isFirst={offset === 0}
          />
        );
      })}
      {below > 0 && <Text color={TUI_COLORS.muted}> ↓ {below} more below</Text>}
    </Box>
  );
}

function IntentStep({
  value,
  cursor,
  cached,
  maxWidth,
}: {
  value: string;
  cursor: number;
  cached: boolean;
  maxWidth: number;
}) {
  const lines = wrapIntentLines(value, maxWidth);
  const { lineIndex, col } = cursorLineAndCol(lines, cursor);
  const maxStart = Math.max(0, lines.length - INTENT_VISIBLE_LINES);
  const windowStart = Math.min(
    maxStart,
    Math.max(0, lineIndex - Math.floor(INTENT_VISIBLE_LINES / 2)),
  );
  const visible = lines.slice(windowStart, windowStart + INTENT_VISIBLE_LINES);
  const below = Math.max(0, lines.length - (windowStart + visible.length));

  return (
    <Box flexDirection="column">
      <Box justifyContent="space-between" marginBottom={1}>
        <Text bold color={TUI_COLORS.text}>
          What is the video about? (optional)
        </Text>
        {cached ? <Text color={TUI_COLORS.muted}>cached · edit or Ctrl+U to clear</Text> : null}
      </Box>
      <Box flexDirection="column" borderStyle="round" borderColor={TUI_COLORS.accent} paddingX={1}>
        {windowStart > 0 && <Text color={TUI_COLORS.muted}>↑ {windowStart} more above</Text>}
        {value.length === 0 ? (
          <Text>
            <Text color={TUI_COLORS.accent}>▌</Text>
            <Text color={TUI_COLORS.muted}>educational video about agents</Text>
          </Text>
        ) : (
          visible.map((line, offset) => {
            const absIdx = windowStart + offset;
            if (absIdx !== lineIndex) {
              return (
                <Text key={absIdx} color={TUI_COLORS.text}>
                  {line.text || " "}
                </Text>
              );
            }
            const before = line.text.slice(0, col);
            const after = line.text.slice(col);
            return (
              <Text key={absIdx} color={TUI_COLORS.text}>
                {before}
                <Text color={TUI_COLORS.accent}>▌</Text>
                {after}
              </Text>
            );
          })
        )}
        {below > 0 && <Text color={TUI_COLORS.muted}>↓ {below} more below</Text>}
      </Box>
      <Box marginTop={1}>
        <Text color={TUI_COLORS.muted}>
          Type or edit topic (Ctrl+J / Shift+Enter for new line). Enter to continue.
        </Text>
      </Box>
    </Box>
  );
}

function StepBody({
  state,
  extraOptions,
  maxIntentWidth,
}: {
  state: WizardState;
  extraOptions: readonly ExtraOption[];
  maxIntentWidth: number;
}) {
  if (state.step === "aspect") {
    return <ChoiceList title="Choose video shape" options={ASPECT_OPTIONS} cursor={state.cursor} />;
  }
  if (state.step === "resolution") {
    return (
      <ChoiceList title="Choose resolution" options={RESOLUTION_OPTIONS} cursor={state.cursor} />
    );
  }
  if (state.step === "cleanup") {
    return (
      <ChoiceList title="How hard should it cut?" options={CLEANUP_OPTIONS} cursor={state.cursor} />
    );
  }
  if (state.step === "graphics") {
    return (
      <ChoiceList
        title="Plan title cards and graphics with an LLM?"
        options={GRAPHICS_OPTIONS}
        cursor={state.cursor}
      />
    );
  }
  if (state.step === "intent") {
    return (
      <IntentStep
        value={state.intent}
        cursor={state.intentCursor}
        cached={state.intentFromCache}
        maxWidth={maxIntentWidth}
      />
    );
  }
  if (state.step === "extras") {
    return (
      <ExtrasMultiSelect
        options={extraOptions}
        cursor={state.cursor}
        selected={state.selectedExtras}
      />
    );
  }
  return (
    <ChoiceList
      title="Render now, or review the cut first?"
      options={REVIEW_OPTIONS}
      cursor={state.cursor}
    />
  );
}

function handleIntentKey(
  input: string,
  key: Key,
  maxWidth: number,
  dispatch: (a: WizardAction) => void,
): void {
  const action = intentActionFromKey(input, key, maxWidth);
  if (action) dispatch(action);
}

function handleListKey(args: {
  input: string;
  key: Key;
  state: WizardState;
  extraOptions: readonly ExtraOption[];
  dispatch: (a: WizardAction) => void;
  onComplete: (selection: ProduceWizardSelection) => void;
}): void {
  const { input, key, state, extraOptions, dispatch, onComplete } = args;
  const delta = navDelta(input, key);
  if (delta !== 0) {
    dispatch({ kind: "move", delta, listLength: stepListLength(state.step, extraOptions.length) });
    return;
  }
  if (state.step === "extras" && input === " ") {
    const opt = extraOptions[state.cursor];
    if (opt) dispatch({ kind: "toggleExtra", value: opt.value });
    return;
  }
  if (!key.return) return;
  if (state.step === "review") {
    const selection = buildWizardSelection(state);
    if (selection) onComplete(selection);
    return;
  }
  dispatch({ kind: "confirm" });
}

function ProduceWizardView({
  inputPath,
  outPath,
  initialResolution = "1080",
  initialIntent,
  sourceIsLandscape,
  watermarkFromConfig = false,
  onComplete,
  onCancel,
}: ProduceWizardViewProps) {
  const { stdout } = useStdout();
  const maxIntentWidth = intentMaxWidth(stdout?.columns);
  const [state, dispatch] = useReducer(
    wizardReducer,
    { initialResolution, initialIntent, sourceIsLandscape },
    createInitialWizardState,
  );
  const extraOptions = extrasOptionsForState(state, watermarkFromConfig);

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      onCancel();
      return;
    }
    if (key.escape) {
      if (state.step === "aspect") onCancel();
      else dispatch({ kind: "back" });
      return;
    }
    if (state.step === "intent") {
      handleIntentKey(input, key, maxIntentWidth, dispatch);
      return;
    }
    handleListKey({ input, key, state, extraOptions, dispatch, onComplete });
  });

  return (
    <TuiPanel
      title="clipyk produce"
      subtitle="Studio wizard"
      footer={footerHintForStep(state.step)}
    >
      <StepBreadcrumb step={state.step} />
      <SummaryStrip
        inputName={basename(inputPath)}
        outName={outPath ? basename(outPath) : "auto"}
        aspect={state.aspect}
        resolution={state.resolution}
        cleanup={state.cleanup}
        graphics={state.graphics}
        extrasCount={state.selectedExtras.size}
      />
      <StepBody state={state} extraOptions={extraOptions} maxIntentWidth={maxIntentWidth} />
    </TuiPanel>
  );
}

/** Run the interactive Ink produce wizard; resolves to null if cancelled. */
export function runProduceWizardInk(
  props: Omit<ProduceWizardViewProps, "onComplete" | "onCancel">,
): Promise<ProduceWizardSelection | null> {
  return runInkPrompt(({ onDone, onCancel }) => (
    <ProduceWizardView {...props} onComplete={onDone} onCancel={onCancel} />
  ));
}
