import { describe, expect, it } from "vite-plus/test";
import { graphicDeleteFor } from "../src/deleteScene.js";
import { editReducer, initialEditState, mintAddedSceneId } from "../src/useEdits.js";

describe("added scenes in editReducer", () => {
  it("addAddedScene mints sequential ids and skips baseIds and existing scene roots", () => {
    let s = initialEditState();
    s = editReducer(s, {
      type: "patchProps",
      sceneId: "added-3@s1",
      patch: { title: "stale half" },
    });
    const predicted = mintAddedSceneId(s.doc, ["scene-1", "added-2"]);
    expect(predicted).toBe("added-4");

    s = editReducer(s, {
      type: "addAddedScene",
      component: "TitleCard",
      props: { title: "Hello" },
      srcStart: 2,
      srcEnd: 5,
      baseIds: ["scene-1", "added-2"],
    });
    expect(s.doc.addedScenes).toEqual([
      { id: "added-4", component: "TitleCard", props: { title: "Hello" }, srcStart: 2, srcEnd: 5 },
    ]);
    expect(s.doc.scenes["added-4"]).toBeUndefined();

    s = editReducer(s, {
      type: "addAddedScene",
      component: "StatCard",
      props: { value: "42", label: "Users" },
      srcStart: 6,
      srcEnd: 9,
      baseIds: ["scene-1"],
      scenePatch: { timing: { srcStart: 5.85, srcEnd: 9 } },
    });
    expect(s.doc.addedScenes?.map((e) => e.id)).toEqual(["added-4", "added-5"]);
    expect(s.doc.scenes["added-5"]?.timing).toEqual({ srcStart: 5.85, srcEnd: 9 });

    const undone = editReducer(s, { type: "undo" });
    expect(undone.doc.addedScenes?.map((e) => e.id)).toEqual(["added-4"]);
    expect(undone.doc.scenes["added-5"]).toBeUndefined();
  });

  it("removeAddedScene removes the entry and every scenes key rooted at it without touching other added scenes", () => {
    let s = initialEditState();
    s = editReducer(s, {
      type: "addAddedScene",
      component: "TitleCard",
      props: { title: "First" },
      srcStart: 1,
      srcEnd: 4,
      baseIds: [],
    });
    s = editReducer(s, {
      type: "addAddedScene",
      component: "TitleCard",
      props: { title: "Tenth" },
      srcStart: 10,
      srcEnd: 13,
      baseIds: ["added-9"],
    });
    s = editReducer(s, { type: "patchProps", sceneId: "added-1", patch: { title: "Edited" } });
    s = editReducer(s, { type: "patchProps", sceneId: "added-1@k2", patch: { title: "Half" } });
    s = editReducer(s, { type: "patchProps", sceneId: "added-10", patch: { title: "Keep me" } });

    const pastBefore = s.past.length;
    s = editReducer(s, { type: "removeAddedScene", id: "added-1" });
    expect(s.past.length).toBe(pastBefore + 1);
    expect(s.doc.addedScenes?.map((e) => e.id)).toEqual(["added-10"]);
    expect(s.doc.scenes["added-1"]).toBeUndefined();
    expect(s.doc.scenes["added-1@k2"]).toBeUndefined();
    expect(s.doc.scenes["added-10"]?.props).toEqual({ title: "Keep me" });

    // Undo restores both the addedScenes entry and its scenes overrides in one step.
    const undone = editReducer(s, { type: "undo" });
    expect(undone.doc.addedScenes?.map((e) => e.id)).toEqual(["added-1", "added-10"]);
    expect(undone.doc.scenes["added-1"]?.props).toEqual({ title: "Edited" });
    expect(undone.doc.scenes["added-1@k2"]?.props).toEqual({ title: "Half" });

    // Removing a non-existent id is a no-op (no undo step).
    expect(editReducer(s, { type: "removeAddedScene", id: "added-99" })).toBe(s);
  });

  it("patchProps supports clearKeys and timing in one undo step, and clearSceneProp removes a single prop", () => {
    let s = initialEditState();
    s = editReducer(s, {
      type: "patchProps",
      sceneId: "added-1",
      patch: { title: "Old", subtitle: "Drop me" },
    });
    s = editReducer(s, {
      type: "patchProps",
      sceneId: "added-1",
      patch: { title: "New" },
      clearKeys: ["subtitle"],
      timing: { srcStart: 2.5, srcEnd: 5.5 },
    });
    expect(s.doc.scenes["added-1"]?.props).toEqual({ title: "New" });
    expect(s.doc.scenes["added-1"]?.timing).toEqual({ srcStart: 2.5, srcEnd: 5.5 });

    const cleared = editReducer(s, { type: "clearSceneProp", sceneId: "added-1", key: "title" });
    expect(cleared.doc.scenes["added-1"]?.props).toEqual({});
    expect(editReducer(cleared, { type: "clearSceneProp", sceneId: "added-1", key: "title" })).toBe(
      cleared,
    );
  });

  it("graphicDeleteFor routes added roots to removeAdded and split halves or plan scenes to hide", () => {
    expect(graphicDeleteFor("added-1")).toEqual({ kind: "removeAdded", id: "added-1" });
    expect(graphicDeleteFor("added-1@s2")).toEqual({ kind: "hide", sceneId: "added-1@s2" });
    expect(graphicDeleteFor("scene-1")).toEqual({ kind: "hide", sceneId: "scene-1" });
    expect(graphicDeleteFor("scene-1@added-1")).toEqual({
      kind: "hide",
      sceneId: "scene-1@added-1",
    });
  });
});
