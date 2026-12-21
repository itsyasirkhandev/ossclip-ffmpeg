import {
  ADDED_OFFERED,
  SCENE_REGISTRY,
  addFormFields,
  addFormProps,
  applyOverrides,
  isSrcTiming,
  resolveSceneProps,
  resolveTimingPin,
  sceneKeyRoot,
  type AddFormField,
  type AddedOffered,
  type OverrideDoc,
  type SceneComponentId,
  type SceneCue,
  type SceneTiming,
  type TimeMap,
  type Word,
} from "@clipyk/core/browser";

/** Matches `SCENE_GAP_SEC` in `@clipyk/core` (`assemble.ts`). */
const SCENE_GAP_SEC = 0.05;
/** Lead-in before the chosen start word when pinning the graphic start. */
const ENTRY_LEAD_SEC = 0.15;
/** Float noise tolerance when matching a cue start to a word time. */
const START_EPS = 1e-6;

/**
 * Plain name and one-line description for each offered template graphic type.
 * Keyed by `AddedOffered` so any new registry type requires copy at compile time.
 */
export const ADD_TYPE_COPY: Record<AddedOffered, { name: string; line: string }> = {
  TitleCard: { name: "Title card", line: "One big line of text" },
  StatCard: { name: "Stat", line: "A number with a short label" },
  RuleCard: { name: "Rule", line: "A short heading over the rule it introduces" },
  StrikethroughReveal: {
    name: "Struck lines",
    line: "Up to four short lines that can be crossed out",
  },
  BulletList: { name: "Bullet list", line: "Two to five short points" },
  FlowDiagram: { name: "Flow", line: "Two to five steps joined in a chain" },
  ChatMock: { name: "Chat", line: "Chat bubbles from a user and an agent" },
  TechBadge: { name: "Tech badge", line: "Floating animated icon + title pill" },
  ValidationChecklist: { name: "Checklist", line: "Animated verification checklist with ✓ / ✗" },
  UploadProgress: { name: "Progress bar", line: "Animated upload or transfer progress card" },
  CodeCard: { name: "Code card", line: "Syntax-styled snippet or diff" },
  KeyShortcut: { name: "Key shortcut", line: "Animated keyboard keycaps" },
  SplitCompare: { name: "Split compare", line: "Two-column Before vs After" },
  AnnotationSpotlight: { name: "Annotation", line: "Spotlight callout" },
  MetricChart: { name: "Metric Chart", line: "Animated bar or line chart" },
};

const FIELDS_CACHE = new Map<AddedOffered, AddFormField[]>();

/** Cached form fields for an offered graphic component. */
export function addFormFieldsFor(component: AddedOffered): AddFormField[] {
  let fields = FIELDS_CACHE.get(component);
  if (fields === undefined) {
    fields = addFormFields(component);
    FIELDS_CACHE.set(component, fields);
  }
  return fields;
}

/** Type guard for whether a component name is in the 7-component offered menu. */
function isAddedOffered(component: string): component is AddedOffered {
  return (ADDED_OFFERED as readonly string[]).includes(component);
}

/**
 * Starting form values for a newly selected type: the first text field
 * prefills with `selectedText` if it fits the field's max length; lists start
 * empty; choices and numbers start unset.
 */
function initialTextValue(selectedText: string, max: number, canPrefill: boolean): string {
  return canPrefill && selectedText.length <= max ? selectedText : "";
}

function initialFieldValue(
  field: AddFormField,
  selectedText: string,
  canPrefill: boolean,
): unknown {
  if (field.kind === "text") return initialTextValue(selectedText, field.max, canPrefill);
  if (field.kind === "list" || field.kind === "messages") return [];
  return undefined;
}

function initialAddValues(component: AddedOffered, selectedText: string): Record<string, unknown> {
  let prefilled = false;
  const values: Record<string, unknown> = {};
  for (const f of addFormFieldsFor(component)) {
    values[f.key] = initialFieldValue(f, selectedText, !prefilled);
    if (f.kind === "text") prefilled = true;
  }
  return values;
}

/** Raw registry schema validation error for scene props, or null when valid. */
function propsIssue(component: AddedOffered, props: Record<string, unknown>): string | null {
  const parsed = SCENE_REGISTRY[component].propsSchema.safeParse(props);
  if (parsed.success) return null;
  const issue = parsed.error.issues[0];
  if (issue === undefined) return "invalid";
  return issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message;
}

/** The list or messages field for a component, or null if it has none. */
export function listFieldOf(
  component: string,
): (AddFormField & { kind: "list" | "messages" }) | null {
  if (!isAddedOffered(component)) return null;
  return (
    addFormFieldsFor(component).find(
      (f): f is AddFormField & { kind: "list" | "messages" } =>
        f.kind === "list" || f.kind === "messages",
    ) ?? null
  );
}

const asString = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Extracts the display/editable text of a list or message entry. */
export function entryText(entry: unknown): string {
  if (typeof entry === "string") return entry;
  if (entry !== null && typeof entry === "object")
    return asString((entry as Record<string, unknown>).text) ?? "";
  return "";
}

/** Replaces an entry's text while preserving any sibling properties (`struck`, `from`, etc.). */
export function withEntryText(entry: unknown, text: string): unknown {
  if (entry !== null && typeof entry === "object" && !Array.isArray(entry))
    return { ...entry, text };
  return text;
}

const capitalize = (word: string): string => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`;

function listItemBlocker(
  list: readonly unknown[],
  one: string,
  plural: string,
  itemMax: number,
): string | null {
  const empty = list.filter((e) => entryText(e).trim() === "").length;
  if (empty > 0) {
    const noun = empty === 1 ? `${one} needs` : `${plural} need`;
    return `${empty} ${noun} text. Type it or delete the row.`;
  }
  const longIdx = list.findIndex((e) => entryText(e).length > itemMax);
  if (longIdx !== -1) {
    return `${capitalize(one)} ${longIdx + 1} is too long (${entryText(list[longIdx]).length}/${itemMax}).`;
  }
  return null;
}

function listFieldBlocker(
  field: AddFormField & { kind: "list" | "messages" },
  value: unknown,
): string | null {
  const list = Array.isArray(value) ? value : [];
  const plural = field.kind === "messages" ? "messages" : field.label.toLowerCase();
  const one = plural.replace(/s$/, "");
  const itemIssue = listItemBlocker(list, one, plural, field.itemMax);
  if (itemIssue !== null) return itemIssue;
  if (list.length < field.min) return `Add at least ${field.min} ${plural}.`;
  if (list.length > field.max) return `${field.max} ${plural} is the most this graphic holds.`;
  return null;
}

function textFieldBlocker(label: string, max: number, value: unknown): string | null {
  const text = typeof value === "string" ? value : "";
  if (text.trim() === "") return `${label} needs text.`;
  if (text.length > max) return `${label} is too long (${text.length}/${max}).`;
  return null;
}

function isIntInRange(value: unknown, min: number, max: number): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function numberFieldBlocker(
  label: string,
  min: number,
  max: number,
  value: unknown,
): string | null {
  return isIntInRange(value, min, max)
    ? null
    : `${label} needs a whole number from ${min} to ${max}.`;
}

function scalarFieldBlocker(
  field: Exclude<AddFormField, { kind: "list" | "messages" }>,
  value: unknown,
): string | null {
  if (field.kind === "text") return textFieldBlocker(field.label, field.max, value);
  if (field.kind === "choice") {
    return typeof value === "string" && field.options.includes(value)
      ? null
      : `Choose the ${field.label.toLowerCase()}.`;
  }
  return numberFieldBlocker(field.label, field.min, field.max, value);
}

/**
 * Human-readable reason the primary Save/Add button is disabled, or null when
 * all fields and the raw registry schema are satisfied.
 */
export function saveBlocker(
  component: AddedOffered,
  props: Record<string, unknown>,
): string | null {
  for (const field of addFormFieldsFor(component)) {
    const value = props[field.key];
    const err =
      field.kind === "list" || field.kind === "messages"
        ? listFieldBlocker(field, value)
        : scalarFieldBlocker(field, value);
    if (err !== null) return err;
  }
  return propsIssue(component, props);
}

/** State held by the graphic editor modal. */
export interface ModalState {
  mode: "add" | "edit";
  component: AddedOffered;
  props: Record<string, unknown>;
  /** Stable React keys parallel to the component's list/messages array (if any). */
  itemIds: readonly number[];
  nextId: number;
  timing: SceneTiming | undefined;
}

/** Payload dispatched when the user confirms Add or Save. */
export interface GraphicEditorSave {
  props: Record<string, unknown>;
  clearKeys: string[];
  timing?: SceneTiming;
}

function listLengthOf(component: AddedOffered, props: Record<string, unknown>): number {
  const field = listFieldOf(component);
  if (field === null) return 0;
  const list = props[field.key];
  return Array.isArray(list) ? list.length : 0;
}

/** Initializes `ModalState` for either add or edit mode. */
export function openModal(input: {
  mode: "add" | "edit";
  component: AddedOffered;
  props: Record<string, unknown>;
  timing?: SceneTiming | undefined;
}): ModalState {
  const count = listLengthOf(input.component, input.props);
  return {
    mode: input.mode,
    component: input.component,
    props: input.props,
    itemIds: Array.from({ length: count }, (_, i) => i),
    nextId: count,
    timing: input.timing,
  };
}

/** Updates props while preserving stable row IDs. */
export function withProps(state: ModalState, props: Record<string, unknown>): ModalState {
  return { ...state, props };
}

/** Removes list/message row `index` and its parallel stable ID. */
export function removeListItem(state: ModalState, index: number): ModalState {
  const field = listFieldOf(state.component);
  if (field === null) return state;
  const list = Array.isArray(state.props[field.key]) ? (state.props[field.key] as unknown[]) : [];
  return {
    ...state,
    props: { ...state.props, [field.key]: list.filter((_, j) => j !== index) },
    itemIds: state.itemIds.filter((_, j) => j !== index),
  };
}

/** Appends a blank row to the component's list/messages field with a fresh ID. */
export function appendListItem(state: ModalState): ModalState {
  const field = listFieldOf(state.component);
  if (field === null) return state;
  const list = Array.isArray(state.props[field.key]) ? (state.props[field.key] as unknown[]) : [];
  const blank =
    field.kind === "messages"
      ? { from: field.from[list.length % field.from.length] ?? "user", text: "" }
      : field.item === "text-object"
        ? { text: "" }
        : "";
  return {
    ...state,
    props: { ...state.props, [field.key]: [...list, blank] },
    itemIds: [...state.itemIds, state.nextId],
    nextId: state.nextId + 1,
  };
}

function sameArrayValue(a: unknown, b: unknown): boolean {
  return (
    Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    a.every((v, i) => sameValue(v, b[i]))
  );
}

function sameRecordValue(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const definedKeys = (r: Record<string, unknown>) =>
    Object.keys(r).filter((k) => r[k] !== undefined);
  const ka = definedKeys(a);
  return ka.length === definedKeys(b).length && ka.every((k) => sameValue(a[k], b[k]));
}

function isNonNullObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object";
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return sameArrayValue(a, b);
  if (!isNonNullObject(a) || !isNonNullObject(b)) return false;
  return sameRecordValue(a, b);
}

/**
 * Computes the minimal save payload between `opened` and `now`, or null when
 * editing and nothing changed.
 */
export function saveFor(opened: ModalState, now: ModalState): GraphicEditorSave | null {
  if (opened.mode === "add") {
    return {
      props: now.props,
      clearKeys: [],
      ...(now.timing !== undefined ? { timing: now.timing } : {}),
    };
  }
  const props: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(now.props)) {
    if (value !== undefined && !sameValue(value, opened.props[key])) props[key] = value;
  }
  const clearKeys = Object.keys(opened.props).filter(
    (key) => opened.props[key] !== undefined && now.props[key] === undefined,
  );
  const timing =
    now.timing !== undefined && !sameValue(now.timing, opened.timing) ? now.timing : undefined;
  if (Object.keys(props).length === 0 && clearKeys.length === 0 && timing === undefined) {
    return null;
  }
  return {
    props,
    clearKeys,
    ...(timing !== undefined ? { timing } : {}),
  };
}

/**
 * Builds the starting props when switching graphic types in add mode, carrying
 * over plain list entries (BulletList, FlowDiagram, StrikethroughReveal) up to
 * the new type's maximum.
 */
export function propsForType(
  to: AddedOffered,
  selectionText: string,
  from: { component: string; props: Record<string, unknown> } | null,
): Record<string, unknown> {
  const props = addFormProps(to, initialAddValues(to, selectionText));
  const target = listFieldOf(to);
  const source = from === null ? null : listFieldOf(from.component);
  if (target?.kind !== "list" || source?.kind !== "list" || from === null) return props;
  const list = from.props[source.key];
  if (!Array.isArray(list)) return props;
  const texts = list.map(entryText).slice(0, target.max);
  return { ...props, [target.key]: texts.map((t) => (target.item === "string" ? t : { text: t })) };
}

/** Output start time of a transcript word on `map`, or null if cut. */
export function wordOutputStart(word: Word, map: TimeMap): number | null {
  return map.mapWord(word)?.start ?? null;
}

/** Indices of transcript words whose source start lies in `[window.srcStart, window.srcEnd)`. */
export function windowWords(
  words: readonly Word[],
  window: { srcStart: number; srcEnd: number },
): number[] {
  const out: number[] = [];
  words.forEach((w, i) => {
    if (w.start >= window.srcStart && w.start < window.srcEnd) out.push(i);
  });
  return out;
}

/** Subset of `windowWords` that are spoken (not cut) on `liveMap`. */
export function blockWords(
  words: readonly Word[],
  window: { srcStart: number; srcEnd: number },
  liveMap: TimeMap,
): number[] {
  return windowWords(words, window).filter((i) => {
    const word = words[i];
    return word !== undefined && wordOutputStart(word, liveMap) !== null;
  });
}

/** Source start of the kept span containing `word`, or null when cut. */
export function keptSpanStartOf(word: Word, map: TimeMap): number | null {
  if (wordOutputStart(word, map) === null) return null;
  return map.spanOf(word.start)?.srcIn ?? null;
}

/**
 * Computes a source-timed pin starting `ENTRY_LEAD_SEC` before `word` on
 * `liveMap`, floored at `prevGraphicEndSec + SCENE_GAP_SEC` and `keptSpanStart`,
 * ending at `cueEndSec`. Returns null if the resulting pin would be inverted.
 */
export function whenRowPin(
  word: Word,
  liveMap: TimeMap,
  keptSpanStart: number,
  prevGraphicEndSec: number | null,
  cueEndSec: number,
): { srcStart: number; srcEnd: number } | null {
  const at = wordOutputStart(word, liveMap);
  if (at === null)
    throw new Error(`graphic editor: "${word.text}" is cut, so nothing can start on it`);
  const minOut = prevGraphicEndSec === null ? -Infinity : prevGraphicEndSec + SCENE_GAP_SEC;
  const outStart = Math.max(at - ENTRY_LEAD_SEC, minOut);
  const srcStart = Math.max(liveMap.toSource(outStart), keptSpanStart);
  const srcEnd = liveMap.toSource(cueEndSec);
  return srcEnd > srcStart ? { srcStart, srcEnd } : null;
}

/** Latest end time of any non-plain graphic starting before `startSec` (excluding `ownRoot`). */
export function previousGraphicEndSec(
  cues: readonly SceneCue[],
  startSec: number,
  ownRoot: string | null,
): number | null {
  let end: number | null = null;
  for (const c of cues) {
    if (c.kind === "plain" || c.startSec >= startSec) continue;
    if (ownRoot !== null && sceneKeyRoot(c.id) === ownRoot) continue;
    if (end === null || c.endSec > end) end = c.endSec;
  }
  return end;
}

/** First word in `blockWordIndices` timed at or after `startSec`. */
export function startWordOf(
  blockWordIndices: readonly number[],
  words: readonly Word[],
  liveMap: TimeMap,
  startSec: number,
): number | null {
  for (const i of blockWordIndices) {
    const word = words[i];
    if (!word) continue;
    const t = wordOutputStart(word, liveMap);
    if (t !== null && t >= startSec - START_EPS) return i;
  }
  return null;
}

/** The word currently being spoken at `sec` on `liveMap`, or null between words. */
export function spokenWordAt(
  windowWordIndices: readonly number[],
  words: readonly Word[],
  liveMap: TimeMap,
  sec: number,
): number | null {
  for (const i of windowWordIndices) {
    const word = words[i];
    if (!word) continue;
    const span = liveMap.mapWord(word);
    if (span !== null && sec >= span.start && sec < span.end) return i;
  }
  return null;
}

/** Formats seconds as `m:ss.s` (tenths precision). */
export function clockText(sec: number): string {
  const tenths = Math.max(0, Math.round(sec * 10));
  const m = Math.floor(tenths / 600);
  const s = (tenths - m * 600) / 10;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

/**
 * Builds the live preview `SceneCue` for the modal by resolving `now.props`
 * against the component registry and applying any unsaved `now.timing` pin.
 * Falls back to `base` when props do not yet validate.
 */
export function previewCue(base: SceneCue, now: ModalState, liveMap: TimeMap | null): SceneCue {
  const component: SceneComponentId = now.component;
  const props = resolveSceneProps(component, now.props);
  if (props === null) return base;
  const cue: SceneCue = { ...base, component, props };
  if (now.timing !== undefined && liveMap !== null) {
    const at = resolveTimingPin(now.timing, liveMap);
    if (at !== null) {
      return { ...cue, startSec: at.startSec, endSec: at.endSec };
    }
  }
  return cue;
}

/** Inputs required to open the graphic editor modal in edit mode. */
export interface EditModalInput {
  component: AddedOffered;
  props: Record<string, unknown>;
  timing: SceneTiming | undefined;
  liveCue: SceneCue;
  window: { srcStart: number; srcEnd: number } | null;
}

function windowFromCueAnchor(
  anchor: SceneCue["anchor"],
  words: readonly Word[] | null,
): { srcStart: number; srcEnd: number } | null {
  if (anchor === undefined || words === null) return null;
  const first = words[anchor.startWord];
  const last = words[anchor.endWord];
  return first && last && last.end > first.start
    ? { srcStart: first.start, srcEnd: last.end }
    : null;
}

function windowFromLiveClock(
  liveCue: SceneCue,
  liveMap: TimeMap | null,
): { srcStart: number; srcEnd: number } | null {
  if (liveMap === null) return null;
  const srcStart = liveMap.toSource(liveCue.startSec);
  const srcEnd = liveMap.toSource(liveCue.endSec);
  return srcEnd > srcStart ? { srcStart, srcEnd } : null;
}

function resolveEditWindow(
  merged: SceneCue,
  liveCue: SceneCue,
  timing: SceneTiming | undefined,
  words: readonly Word[] | null,
  liveMap: TimeMap | null,
): { srcStart: number; srcEnd: number } | null {
  if (timing !== undefined && isSrcTiming(timing)) {
    return { srcStart: timing.srcStart, srcEnd: timing.srcEnd };
  }
  return windowFromCueAnchor(merged.anchor, words) ?? windowFromLiveClock(liveCue, liveMap);
}

/**
 * Builds `EditModalInput` for `rootId` (joining split halves into one window),
 * or null if the block does not exist or uses a non-editable component.
 */
export function editModalInput(args: {
  rootId: string;
  cues: readonly SceneCue[];
  base: readonly SceneCue[];
  doc: OverrideDoc;
  words: readonly Word[] | null;
  liveMap: TimeMap | null;
}): EditModalInput | null {
  const { rootId, cues, base, doc, words, liveMap } = args;
  const halves = cues.filter((c) => c.kind !== "plain" && sceneKeyRoot(c.id) === rootId);
  const shown = halves.find((c) => c.id === rootId) ?? halves[0];
  if (shown === undefined) return null;
  const liveCue: SceneCue = {
    ...shown,
    startSec: Math.min(...halves.map((c) => c.startSec)),
    endSec: Math.max(...halves.map((c) => c.endSec)),
  };
  const baseCue = base.find((c) => c.id === rootId);
  const merged = baseCue === undefined ? shown : (applyOverrides([baseCue], doc).cues[0] ?? shown);
  const component = merged.component;
  if (component === undefined || !isAddedOffered(component)) return null;
  const own = doc.scenes[rootId];
  return {
    component,
    props: merged.props ?? {},
    timing: own?.timing,
    liveCue,
    window: resolveEditWindow(merged, liveCue, own?.timing, words, liveMap),
  };
}

/** Returns true when an open graphic editor modal has nothing to display and should close. */
export function graphicModalStale(
  mode: "add" | "edit",
  hasLive: boolean,
  editable: boolean,
): boolean {
  return !hasLive || (mode === "edit" && !editable);
}
