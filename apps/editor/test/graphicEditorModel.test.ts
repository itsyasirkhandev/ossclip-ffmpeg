import { describe, expect, it } from "vite-plus/test";
import {
  ADDED_OFFERED,
  OverrideDocSchema,
  emptyOverrideDoc,
  mapFromKeptSpans,
  type SceneCue,
  type Word,
} from "@ossclip/core/browser";
import {
  ADD_TYPE_COPY,
  addFormFieldsFor,
  addFormIssue,
  appendListItem,
  blockWords,
  clockText,
  editModalInput,
  entryText,
  graphicModalStale,
  initialAddValues,
  isAddedOffered,
  keptSpanStartOf,
  listFieldOf,
  openModal,
  previewCue,
  previousGraphicEndSec,
  propsForType,
  propsIssue,
  removeListItem,
  saveBlocker,
  saveFor,
  spokenWordAt,
  startWordOf,
  whenRowPin,
  windowWords,
  withEntryText,
  withProps,
  wordOutputStart,
} from "../src/graphicEditorModel";

const words: Word[] = [
  { text: "first", start: 1.0, end: 1.3 },
  { text: "second", start: 1.5, end: 1.8 },
  { text: "cutword", start: 2.2, end: 2.6 },
  { text: "third", start: 3.1, end: 3.5 },
  { text: "fourth", start: 3.6, end: 4.0 },
];

// Keeps [0, 2) -> [0, 2) and [3, 6) -> [2, 5); [2, 3) is cut.
const cutMap = mapFromKeptSpans([
  { srcIn: 0, srcOut: 2, outIn: 0, outOut: 2 },
  { srcIn: 3, srcOut: 6, outIn: 2, outOut: 5 },
]);

const makeCue = (
  id: string,
  startSec: number,
  endSec: number,
  extra: Partial<SceneCue> = {},
): SceneCue => ({
  id,
  layout: "video-top",
  component: "TitleCard",
  props: { title: "Hello" },
  startSec,
  endSec,
  ...extra,
});

describe("ADD_TYPE_COPY & form metadata", () => {
  it("provides concise copy and cached fields for all 13 offered components", () => {
    expect(ADDED_OFFERED).toHaveLength(15);
    for (const c of ADDED_OFFERED) {
      expect(isAddedOffered(c)).toBe(true);
      expect(ADD_TYPE_COPY[c].name.length).toBeGreaterThan(0);
      expect(ADD_TYPE_COPY[c].line.length).toBeLessThan(60);
      const first = addFormFieldsFor(c);
      expect(first.length).toBeGreaterThan(0);
      expect(addFormFieldsFor(c)).toBe(first);
    }
    expect(isAddedOffered("TerminalMock")).toBe(false);
    expect(isAddedOffered("ScreenshotFrame")).toBe(false);
  });

  it("prefills the first text field when selectedText fits, and leaves it blank when too long", () => {
    expect(initialAddValues("TitleCard", "Short hook")).toEqual({ title: "Short hook" });
    expect(initialAddValues("TitleCard", "a".repeat(80))).toEqual({ title: "" });
    expect(initialAddValues("StatCard", "123")).toEqual({ value: "123", label: "" });
    expect(initialAddValues("BulletList", "ignored")).toEqual({ items: [] });
    expect(initialAddValues("ChatMock", "ignored")).toEqual({ messages: [] });
  });
});

describe("validation: propsIssue, addFormIssue & saveBlocker", () => {
  it("reports friendly blockers for empty text, over-length text, and list counts", () => {
    expect(saveBlocker("TitleCard", { title: "   " })).toBe("Title needs text.");
    expect(saveBlocker("TitleCard", { title: "x".repeat(49) })).toBe("Title is too long (49/48).");
    expect(saveBlocker("TitleCard", { title: "Valid" })).toBeNull();
    expect(propsIssue("TitleCard", { title: "Valid" })).toBeNull();
    expect(addFormIssue("TitleCard", { title: "" })).not.toBeNull();

    expect(saveBlocker("BulletList", { items: ["One"] })).toBe("Add at least 2 items.");
    expect(saveBlocker("BulletList", { items: ["One", ""] })).toBe(
      "1 item needs text. Type it or delete the row.",
    );
    expect(saveBlocker("BulletList", { items: ["", ""] })).toBe(
      "2 items need text. Type it or delete the row.",
    );
    expect(saveBlocker("BulletList", { items: ["One", "x".repeat(40)] })).toBe(
      "Item 2 is too long (40/36).",
    );
    expect(saveBlocker("BulletList", { items: ["1", "2", "3", "4", "5", "6"] })).toBe(
      "5 items is the most this graphic holds.",
    );
    expect(saveBlocker("BulletList", { items: ["One", "Two"] })).toBeNull();
  });

  it("validates ChatMock messages and StrikethroughReveal text-object entries", () => {
    expect(saveBlocker("ChatMock", { messages: [] })).toBe("Add at least 1 messages.");
    expect(saveBlocker("ChatMock", { messages: [{ from: "user", text: "Hi" }] })).toBeNull();
    expect(addFormIssue("StrikethroughReveal", { lines: ["Not this"] })).toBeNull();
    expect(entryText({ text: "Line", struck: true })).toBe("Line");
    expect(withEntryText({ text: "Old", struck: true }, "New")).toEqual({
      text: "New",
      struck: true,
    });
    expect(withEntryText("Old", "New")).toBe("New");
  });
});

describe("ModalState mutations, saveFor & propsForType", () => {
  it("maintains stable itemIds across appendListItem and removeListItem", () => {
    let st = openModal({ mode: "add", component: "BulletList", props: { items: ["A", "B"] } });
    expect(st.itemIds).toEqual([0, 1]);
    st = appendListItem(st);
    expect(st.props.items).toEqual(["A", "B", ""]);
    expect(st.itemIds).toEqual([0, 1, 2]);
    st = removeListItem(st, 0);
    expect(st.props.items).toEqual(["B", ""]);
    expect(st.itemIds).toEqual([1, 2]);
    st = withProps(st, { items: ["B2", "C"] });
    expect(st.itemIds).toEqual([1, 2]);
  });

  it("alternates ChatMock sender on appendListItem", () => {
    let st = openModal({ mode: "add", component: "ChatMock", props: { messages: [] } });
    st = appendListItem(st);
    st = appendListItem(st);
    expect(st.props.messages).toEqual([
      { from: "user", text: "" },
      { from: "agent", text: "" },
    ]);
  });

  it("returns null from saveFor when edit made no changes, and minimal diff when changed", () => {
    const opened = openModal({
      mode: "edit",
      component: "TitleCard",
      props: { title: "Hi", eyebrow: "NEW" },
      timing: undefined,
    });
    expect(saveFor(opened, opened)).toBeNull();

    const edited = withProps(opened, { title: "Updated", eyebrow: undefined });
    expect(saveFor(opened, edited)).toEqual({
      props: { title: "Updated" },
      clearKeys: ["eyebrow"],
    });

    const timed = { ...opened, timing: { srcStart: 1.2, srcEnd: 3.4 } };
    expect(saveFor(opened, timed)).toEqual({
      props: {},
      clearKeys: [],
      timing: { srcStart: 1.2, srcEnd: 3.4 },
    });
  });

  it("always returns full props from saveFor in add mode", () => {
    const opened = openModal({ mode: "add", component: "TitleCard", props: { title: "Hi" } });
    expect(saveFor(opened, opened)).toEqual({ props: { title: "Hi" }, clearKeys: [] });
  });

  it("carries over list items across plain list types up to target max, skipping ChatMock", () => {
    const carried = propsForType("StrikethroughReveal", "sel", {
      component: "BulletList",
      props: { items: ["A", "B", "C", "D", "E"] },
    });
    expect(carried).toEqual({
      lines: [{ text: "A" }, { text: "B" }, { text: "C" }, { text: "D" }],
    });
    const toChat = propsForType("ChatMock", "sel", {
      component: "BulletList",
      props: { items: ["A", "B"] },
    });
    expect(toChat).toEqual({ messages: [] });
    expect(listFieldOf("TitleCard")).toBeNull();
    expect(listFieldOf("BulletList")?.key).toBe("items");
  });
});

describe("word timing, When-row pins & preview helpers", () => {
  it("finds windowWords, spoken blockWords, keptSpanStartOf, startWordOf and spokenWordAt", () => {
    const win = { srcStart: 1.0, srcEnd: 4.0 };
    expect(windowWords(words, win)).toEqual([0, 1, 2, 3, 4]);
    expect(blockWords(words, win, cutMap)).toEqual([0, 1, 3, 4]);
    expect(wordOutputStart(words[2]!, cutMap)).toBeNull();
    expect(wordOutputStart(words[3]!, cutMap)).toBeCloseTo(2.1, 6);
    expect(keptSpanStartOf(words[2]!, cutMap)).toBeNull();
    expect(keptSpanStartOf(words[3]!, cutMap)).toBe(3);

    expect(startWordOf([0, 1, 3, 4], words, cutMap, 1.4)).toBe(1);
    expect(spokenWordAt([0, 1, 2, 3, 4], words, cutMap, 2.2)).toBe(3);
    expect(spokenWordAt([0, 1, 2, 3, 4], words, cutMap, 1.95)).toBeNull();
    expect(clockText(65.26)).toBe("1:05.3");
  });

  it("computes whenRowPin with lead-in, gap floor, kept-span floor, and rejects inverted pins", () => {
    // words[3] is at src 3.1 -> out 2.1; lead 0.15 -> out 1.95 -> src 1.95, floored by keptSpanStart 3.0!
    const pin = whenRowPin(words[3]!, cutMap, 3, null, 4.0);
    expect(pin).toEqual({ srcStart: 3, srcEnd: 5 });

    // Respects previous graphic end + SCENE_GAP_SEC (0.05)
    const afterPrev = whenRowPin(words[1]!, cutMap, 0, 1.4, 3.0);
    expect(afterPrev?.srcStart).toBeCloseTo(1.45, 6);

    // Inverted pin (word after cueEndSec) returns null
    expect(whenRowPin(words[4]!, cutMap, 3, null, 2.0)).toBeNull();

    // Cut word throws
    expect(() => whenRowPin(words[2]!, cutMap, 0, null, 4.0)).toThrow(/is cut/);
  });

  it("finds previousGraphicEndSec ignoring plain takes and own split halves", () => {
    const cues = [
      makeCue("take-0", 0, 10, { kind: "plain" }),
      makeCue("scene-1", 0.5, 2.0),
      makeCue("scene-2", 3.0, 4.5),
      makeCue("scene-2@s1", 4.5, 6.0),
    ];
    expect(previousGraphicEndSec(cues, 4.6, "scene-2")).toBe(2.0);
    expect(previousGraphicEndSec(cues, 0.5, "scene-1")).toBeNull();
  });

  it("applies props and timing pin in previewCue, falling back to base on invalid props", () => {
    const base = makeCue("added-1", 1.0, 2.5);
    const valid = openModal({
      mode: "edit",
      component: "TitleCard",
      props: { title: "Fresh" },
      timing: { srcStart: 3.1, srcEnd: 4.5 },
    });
    const out = previewCue(base, valid, cutMap);
    expect(out.props).toEqual({ title: "Fresh" });
    expect(out.startSec).toBeCloseTo(2.1, 6);
    expect(out.endSec).toBeCloseTo(3.5, 6);

    const invalid = openModal({ mode: "edit", component: "TitleCard", props: { title: "" } });
    expect(previewCue(base, invalid, cutMap)).toBe(base);
  });

  it("builds editModalInput by joining split halves and rejects non-offered types", () => {
    const base = [makeCue("scene-1", 1.0, 3.5, { anchor: { startWord: 0, endWord: 3 } })];
    const cues = [makeCue("scene-1", 1.0, 2.0), makeCue("scene-1@s1", 2.0, 3.5)];
    const doc = OverrideDocSchema.parse({
      ...emptyOverrideDoc(),
      scenes: { "scene-1": { props: { title: "Edited" } } },
    });
    const input = editModalInput({ rootId: "scene-1", cues, base, doc, words, liveMap: cutMap });
    expect(input).not.toBeNull();
    expect(input?.component).toBe("TitleCard");
    expect(input?.props).toEqual({ title: "Edited" });
    expect(input?.liveCue.startSec).toBe(1.0);
    expect(input?.liveCue.endSec).toBe(3.5);
    expect(input?.window).toEqual({ srcStart: 1.0, srcEnd: 3.5 });

    const terminal = [
      makeCue("scene-2", 1, 2, {
        component: "TerminalMock",
        props: { windows: [{ title: "t", lines: ["x"] }] },
      }),
    ];
    expect(
      editModalInput({
        rootId: "scene-2",
        cues: terminal,
        base: terminal,
        doc: emptyOverrideDoc(),
        words,
        liveMap: cutMap,
      }),
    ).toBeNull();
    expect(graphicModalStale("add", false, false)).toBe(true);
    expect(graphicModalStale("edit", true, false)).toBe(true);
    expect(graphicModalStale("edit", true, true)).toBe(false);
  });
});
