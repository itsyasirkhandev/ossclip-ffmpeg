/**
 * Ids the scene library hands out for elements that live INSIDE an array
 * prop rather than as their own top-level prop key (`packages/scenes`'
 * `line-N`/`node-N`/`message-N`/`window-N`). A plain `patchProps(sceneId, {
 * [elementId]: text })` — which works for `TitleCard`/`StatCard`/`RuleCard`/
 * `ScreenshotFrame`, where `data-edit-id` names an actual top-level prop —
 * writes into one of these ids as a prop key nothing ever reads, silently
 * losing the retype.
 */
type DynamicKind = "line" | "node" | "message" | "item" | "window";

const DYNAMIC_ID = /^(line|node|message|window|item)-(\d+)$/;

const DYNAMIC_FIELD: Record<DynamicKind, string> = {
  line: "lines",
  node: "nodes",
  item: "items",
  window: "windows",
  message: "messages",
};

interface DynamicTarget {
  kind: DynamicKind;
  idx: number;
  field: string;
  arr: unknown[];
}

function parseDynamicId(elementId: string): { kind: DynamicKind; idx: number } | null {
  const m = DYNAMIC_ID.exec(elementId);
  if (!m) return null;
  return { kind: m[1] as DynamicKind, idx: Number(m[2]) };
}

function isCtaKeywordMessage(
  parsed: { kind: DynamicKind; idx: number },
  props: Record<string, unknown>,
): boolean {
  return (
    parsed.kind === "message" &&
    parsed.idx === 0 &&
    typeof props.keyword === "string" &&
    props.keyword.length > 0
  );
}

function resolveDynamicTarget(
  parsed: { kind: DynamicKind; idx: number },
  props: Record<string, unknown>,
): DynamicTarget | null {
  const field = DYNAMIC_FIELD[parsed.kind];
  const arr = props[field];
  if (!Array.isArray(arr) || parsed.idx < 0 || parsed.idx >= arr.length) return null;
  return { kind: parsed.kind, idx: parsed.idx, field, arr };
}

function patchDynamicItem(kind: DynamicKind, item: unknown, text: string): unknown {
  if (kind === "node" || (kind === "item" && typeof item === "string")) return text;
  if (typeof item !== "object" || item === null) return null;
  const record = item as Record<string, unknown>;
  if (kind === "window") {
    const lines = text
      .split("\n")
      .slice(0, 6)
      .map((l) => l.slice(0, 40));
    return { ...record, lines };
  }
  return { ...record, text };
}

function readWindowLines(record: Record<string, unknown> | null): string | null {
  const lines = record?.lines;
  if (!Array.isArray(lines)) return null;
  return lines.every((l) => typeof l === "string") ? lines.join("\n") : null;
}

function readDynamicItem(kind: DynamicKind, item: unknown): string | null {
  if (kind === "node" || (kind === "item" && typeof item === "string"))
    return typeof item === "string" ? item : null;
  const record = item as Record<string, unknown> | null;
  if (kind === "window") return readWindowLines(record);
  return typeof record?.text === "string" ? record.text : null;
}

export function buildArrayPatch(
  elementId: string,
  props: Record<string, unknown>,
  text: string,
): Record<string, unknown> | null {
  const parsed = parseDynamicId(elementId);
  if (!parsed) return null;
  if (isCtaKeywordMessage(parsed, props)) {
    const mapped = text
      .trim()
      .replace(/^"(.*)"$/, "$1")
      .toLowerCase();
    return mapped ? { keyword: mapped } : null;
  }
  const target = resolveDynamicTarget(parsed, props);
  if (!target) return null;
  const updated = patchDynamicItem(target.kind, target.arr[target.idx], text);
  if (updated === null) return null;
  const next = target.arr.slice();
  next[target.idx] = updated;
  return { [target.field]: next };
}

export function elementTextOf(elementId: string, props: Record<string, unknown>): string | null {
  const parsed = parseDynamicId(elementId);
  if (!parsed) {
    const v = props[elementId];
    return typeof v === "string" ? v : null;
  }
  if (isCtaKeywordMessage(parsed, props)) return props.keyword as string;
  const target = resolveDynamicTarget(parsed, props);
  if (!target) return null;
  return readDynamicItem(target.kind, target.arr[target.idx]);
}

export function blurTypingElement(): void {
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    active.blur();
  }
}

/**
 * The hit layer itself — plus, it turns out, several of Remotion's own
 * internal wrapper divs (Sequence/AbsoluteFill nodes that keep
 * `pointer-events: auto` regardless of an ancestor's `none`) — sit on top
 * of the tagged scene leaves. A single toggle only sees through ONE layer,
 * so this walks `elementFromPoint` down through however many stacked
 * layers there are, disabling each just long enough to see what's under
 * it, until it lands on a tagged element (or gives up), then restores
 * everything it touched.
 */
export function elementBelow(clientX: number, clientY: number): Element | null {
  // Restore each element's PREVIOUS inline value, never "": several targets
  // (caption words, the scene slots) carry a React inline pointer-events,
  // and clearing it leaves them unhittable until React happens to re-render
  // them — which is how the first click of a double-click used to make the
  // caption word invisible to the second.
  const touched: Array<{ el: HTMLElement; prev: string }> = [];
  let result: Element | null = null;
  for (let i = 0; i < 25; i++) {
    const el = document.elementFromPoint(clientX, clientY);
    if (!el || el === document.documentElement || el === document.body) {
      result = el;
      break;
    }
    result = el;
    if (
      el.hasAttribute("data-edit-id") ||
      el.hasAttribute("data-edit-scene") ||
      el.hasAttribute("data-caption-word") ||
      el.hasAttribute("data-edit-overlay") ||
      // Inside the video slot (any descendant — the deepest hit is usually
      // the <video> itself): stop, `findVideoFrom` walks up to the tag.
      el.closest("[data-edit-video]") !== null ||
      // A real control (the Player's buttons, the rate chip): the press is
      // its — stop the descent so it can never be mistaken for the video
      // slot underneath it.
      ["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)
    ) {
      break;
    }
    if (!(el instanceof HTMLElement)) break;
    touched.push({ el, prev: el.style.pointerEvents });
    el.style.pointerEvents = "none";
  }
  touched.forEach(({ el, prev }) => {
    el.style.pointerEvents = prev;
  });
  return result;
}
