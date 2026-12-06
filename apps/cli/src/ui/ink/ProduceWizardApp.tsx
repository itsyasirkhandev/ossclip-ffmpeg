import { basename } from "node:path";
import React, { useReducer } from "react";
import { Box, Text, useInput, type Key } from "ink";
import type { ProduceAnswers } from "../../interactive/produce-argv";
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
  initialResolution?: "720" | "1080";
  watermarkFromConfig?: boolean;
  onComplete: (selection: ProduceWizardSelection) => void;
  onCancel: () => void;
}

const EXTRAS_WINDOW = 8;

function sanitizeSingleLineText(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (ch === "\r" || ch === "\n") out += " ";
    else if (code >= 0x20 && code !== 0x7f) out += ch;
  }
  return out;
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

function SummaryStrip(props: {
  inputName: string;
  outName: string;
  aspect: ProduceAnswers["aspect"];
  resolution: "720" | "1080";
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
      <Box justifyContent="space-between">
        <Text color={TUI_COLORS.muted}>
          In: <Text color={TUI_COLORS.text}>{props.inputName}</Text>
        </Text>
        <Text color={TUI_COLORS.muted}>
          Out: <Text color={TUI_COLORS.text}>{props.outName}</Text>
        </Text>
      </Box>
      <Box>
        <Text color={TUI_COLORS.muted}>
          {props.aspect} · {props.resolution}p · cut:{props.cleanup} · graphics:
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
          <Box key={opt.value}>
            <Text bold={active} color={active ? TUI_COLORS.accent : TUI_COLORS.muted}>
              {active ? "▸ " : "  "}
              {opt.label}
            </Text>
            {opt.hint ? <Text color={TUI_COLORS.muted}>  {opt.hint}</Text> : null}
          </Box>
        );
      })}
    </Box>
  );
}

function ExtrasMultiSelect({
  options,
  cursor,
  selected,
}: {
  options: readonly { value: string; label: string; hint: string }[];
  cursor: number;
  selected: ReadonlySet<string>;
}) {
  const maxStart = Math.max(0, options.length - EXTRAS_WINDOW);
  const windowStart = Math.min(maxStart, Math.max(0, cursor - Math.floor(EXTRAS_WINDOW / 2)));
  const visible = options.slice(windowStart, windowStart + EXTRAS_WINDOW);
  const below = Math.max(0, options.length - (windowStart + visible.length));

  return (
    <Box flexDirection="column">
      <Box justifyContent="space-between" marginBottom={1}>
        <Text bold color={TUI_COLORS.text}>
          Extras and polish
        </Text>
        <Text color={TUI_COLORS.highlight}>{selected.size} selected</Text>
      </Box>
      {windowStart > 0 && <Text color={TUI_COLORS.muted}>  ↑ {windowStart} more above</Text>}
      {visible.map((opt, offset) => {
        const active = windowStart + offset === cursor;
        const checked = selected.has(opt.value);
        return (
          <Box key={opt.value}>
            <Text color={active ? TUI_COLORS.accent : TUI_COLORS.muted}>
              {active ? "▸ " : "  "}
            </Text>
            <Text color={checked ? TUI_COLORS.success : TUI_COLORS.muted} bold={checked}>
              {checked ? "[✓] " : "[ ] "}
            </Text>
            <Text bold={active} color={active ? TUI_COLORS.text : TUI_COLORS.muted}>
              {opt.label}
            </Text>
            <Text color={TUI_COLORS.muted}>  {opt.hint}</Text>
          </Box>
        );
      })}
      {below > 0 && <Text color={TUI_COLORS.muted}>  ↓ {below} more below</Text>}
    </Box>
  );
}

function IntentStep({ value }: { value: string }) {
  return (
    <Box flexDirection="column">
      <Box marginBottom={1}>
        <Text bold color={TUI_COLORS.text}>
          What is the video about? (optional)
        </Text>
      </Box>
      <Box borderStyle="round" borderColor={TUI_COLORS.accent} paddingX={1}>
        <Text color={value ? TUI_COLORS.text : TUI_COLORS.muted}>
          {value || "educational video about agents"}
        </Text>
        <Text color={TUI_COLORS.accent}>▌</Text>
      </Box>
      <Box marginTop={1}>
        <Text color={TUI_COLORS.muted}>Type a short topic, or press Enter to skip.</Text>
      </Box>
    </Box>
  );
}

function StepBody({
  state,
  extraOptions,
}: {
  state: WizardState;
  extraOptions: readonly { value: string; label: string; hint: string }[];
}) {
  if (state.step === "aspect") {
    return <ChoiceList title="Choose video shape" options={ASPECT_OPTIONS} cursor={state.cursor} />;
  }
  if (state.step === "resolution") {
    return <ChoiceList title="Choose resolution" options={RESOLUTION_OPTIONS} cursor={state.cursor} />;
  }
  if (state.step === "cleanup") {
    return <ChoiceList title="How hard should it cut?" options={CLEANUP_OPTIONS} cursor={state.cursor} />;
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
  if (state.step === "intent") return <IntentStep value={state.intent} />;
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

function handleIntentKey(input: string, key: Key, dispatch: (a: WizardAction) => void): void {
  if (key.return) {
    dispatch({ kind: "confirm" });
    return;
  }
  if (key.backspace || key.delete) {
    dispatch({ kind: "intentBackspace" });
    return;
  }
  if (input && !key.ctrl && !key.meta) {
    const clean = sanitizeSingleLineText(input);
    if (clean) dispatch({ kind: "intentAppend", text: clean });
  }
}

function handleListKey(args: {
  input: string;
  key: Key;
  state: WizardState;
  extraOptions: readonly { value: string; label: string; hint: string }[];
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

export function ProduceWizardView({
  inputPath,
  outPath,
  initialResolution = "1080",
  watermarkFromConfig = false,
  onComplete,
  onCancel,
}: ProduceWizardViewProps) {
  const [state, dispatch] = useReducer(
    wizardReducer,
    initialResolution,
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
      handleIntentKey(input, key, dispatch);
      return;
    }
    handleListKey({ input, key, state, extraOptions, dispatch, onComplete });
  });

  return (
    <TuiPanel
      title="ossclip produce"
      subtitle="Studio Wizard"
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
      <StepBody state={state} extraOptions={extraOptions} />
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
