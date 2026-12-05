/**
 * Ids the scene library hands out for elements that live INSIDE an array
 * prop rather than as their own top-level prop key (`packages/scenes`'
 * `line-N`/`node-N`/`message-N`/`window-N`). A plain `patchProps(sceneId, {
 * [elementId]: text })` — which works for `TitleCard`/`StatCard`/`RuleCard`/
 * `ScreenshotFrame`, where `data-edit-id` names an actual top-level prop —
 * writes into one of these ids as a prop key nothing ever reads, silently
 * losing the retype.
 */
const DYNAMIC_ID = /^(line|node|message|window|item)-(\d+)$/;

/**
 * Map a `line-N`/`node-N`/`message-N` id back to the array field it actually
 * lives in and return the prop PATCH that rewrites just that entry —
 * `null` if the id doesn't decompose this way, the cue has no matching
 * array, or the index is out of range. `window-N` (a `TerminalMock` window:
 * a title PLUS several lines) edits as one multiline blob — newline per
 * rendered terminal line, the title left untouched — because its lines
 * carry no ids of their own, so refusing the window here left TerminalMock
 * the only component with untouchable text (field report 2026-08-07).
 */
export function buildArrayPatch(
  elementId: string,
  props: Record<string, unknown>,
  text: string,
): Record<string, unknown> | null {
  const m = DYNAMIC_ID.exec(elementId);
  if (!m) return null;
  const kind = m[1] as "line" | "node" | "message" | "item" | "window";
  const idx = Number(m[2]);
  // ChatMock's CTA mode (props.keyword set) renders exactly ONE synthetic
  // bubble showing the keyword and ignores `props.messages` entirely
  // (FINDINGS §28b, `chatBubbles` in packages/scenes/src/fit.ts) — patching
  // `messages[0]` here would silently no-op the retype. The rendered text is
  // `"${keyword.toUpperCase()}"` (quote-wrapped, uppercased), so map it back
  // to a plain keyword instead of writing the decorated form into the prop.
  // The seed for an in-place edit (as opposed to a full retype) is the LIVE
  // decorated `textContent` (see the double-click handler below), so an edit
  // that only tweaks a letter or two — rather than replacing the whole
  // string — still carries the quotes and uppercasing through to here.
  // Lowercasing unconditionally (in addition to stripping the quotes) is the
  // simplest rule that closes that off: the keyword is uppercased again at
  // render time regardless, and it's matched case-insensitively against the
  // caption track, so no information is lost either way.
  if (kind === "message" && idx === 0 && typeof props.keyword === "string" && props.keyword) {
    const mapped = text.trim().replace(/^"(.*)"$/, "$1").toLowerCase();
    return mapped ? { keyword: mapped } : null;
  }
  const field =
    kind === "line"
      ? "lines"
      : kind === "node"
        ? "nodes"
        : kind === "item"
          ? "items"
          : kind === "window"
            ? "windows"
            : "messages";
  const arr = props[field];
  if (!Array.isArray(arr) || idx < 0 || idx >= arr.length) return null;
  const next = arr.slice();
  const item = next[idx];
  if (kind === "node" || kind === "item") {
    // FlowDiagram's `nodes` and BulletList's `items` are plain string[] —
    // the whole entry IS the text.
    next[idx] = text;
  } else if (kind === "window") {
    // A TerminalMock window's text is its `lines` array, and those lines
    // carry no per-line edit ids (only the window div is tagged), so the
    // panel edits the whole window as a newline-joined blob (field report
    // 2026-08-07). Split preserves empty lines — a blank terminal line is a
    // thing the author may want — and never touches `title`.
    if (typeof item !== "object" || item === null) return null;
    // TerminalMockProps' bounds (max 6 lines of max 40 chars) are enforced
    // HERE, at commit, because the override merge never re-validates props:
    // an out-of-schema override renders silently today and a component
    // swap-away-and-back would drop it. Silent truncation, not rejection,
    // because this is live typing — a keystroke stream has no single moment
    // to fail loudly at, unlike a parsed flag (the zod house rule's home).
    const lines = text
      .split("\n")
      .slice(0, 6)
      .map((l) => l.slice(0, 40));
    next[idx] = { ...(item as Record<string, unknown>), lines };
  } else {
    if (typeof item !== "object" || item === null) return null;
    next[idx] = { ...(item as Record<string, unknown>), text };
  }
  return { [field]: next };
}

/**
 * The current text an element id names — `buildArrayPatch`'s read direction
 * (R12 §49). Top-level string props read directly; the array-backed
 * `line-N`/`node-N`/`message-N` ids read out of their arrays; a CTA-mode
 * `message-0` reads the keyword (which is what a patch there writes); a
 * `window-N` (a TerminalMock window) reads its `lines` newline-joined —
 * the shape the window arm of `buildArrayPatch` writes back (field report
 * 2026-08-07). Null means "no text control".
 */
export function elementTextOf(
  elementId: string,
  props: Record<string, unknown>,
): string | null {
  const m = DYNAMIC_ID.exec(elementId);
  if (!m) {
    const v = props[elementId];
    return typeof v === "string" ? v : null;
  }
  const kind = m[1] as "line" | "node" | "message" | "item" | "window";
  const idx = Number(m[2]);
  if (kind === "message" && idx === 0 && typeof props.keyword === "string" && props.keyword) {
    return props.keyword;
  }
  const field =
    kind === "line"
      ? "lines"
      : kind === "node"
        ? "nodes"
        : kind === "item"
          ? "items"
          : kind === "window"
            ? "windows"
            : "messages";
  const arr = props[field];
  if (!Array.isArray(arr) || idx < 0 || idx >= arr.length) return null;
  const item = arr[idx];
  if (kind === "node" || kind === "item") return typeof item === "string" ? item : null;
  if (kind === "window") {
    const lines = (item as Record<string, unknown> | null)?.lines;
    return Array.isArray(lines) && lines.every((l) => typeof l === "string")
      ? lines.join("\n")
      : null;
  }
  const text = (item as Record<string, unknown> | null)?.text;
  return typeof text === "string" ? text : null;
}

/**
 * Blur an INPUT/TEXTAREA before a click elsewhere is handled (PLAN
 * 2026-08-04 Task 2, bug 6): the Inspector's own text fields — the
 * `element-text` input, every `NumberField`, `ThemeField` — already write
 * their edit on every `onChange`, not on blur (verified by reading them:
 * none gates its `onCommit`/`patch*` call behind a blur handler), so
 * dropping focus here only clears the STALE FOCUS, never the last-typed
 * value — a click away from a field commits what was typed, it does not
 * discard it. Without this, `document.activeElement` stays on the field and
 * Overlay's global keydown guard (`isTypingContext`) keeps routing every
 * keystroke into it instead of the shortcut the click was reaching for —
 * exactly bug 6 as filed (clicking the timeline doesn't blur the field).
 * Deliberately narrower than `isTypingContext` below (no SELECT, no
 * contentEditable): a dropdown or a range slider has no free-typed value a
 * click could discard, so there is nothing here for them to lose.
 */
function sameRect(a: DOMRect | null, b: DOMRect | null): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.left === b.left &&
      a.top === b.top &&
      a.width === b.width &&
      a.height === b.height)
  );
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
