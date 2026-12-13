import { describe, expect, it } from "vite-plus/test";
import type { SceneCue } from "@ossclip/core/browser";
import { buildArrayPatch, elementTextOf } from "../src/overlayUtils";
import { resolveChecklistItemState } from "../src/inspectorHelpers";

describe("ValidationChecklist element editing helpers", () => {
  const props = {
    title: "Server Validation",
    status: "Verified",
    items: [
      { text: "Auth Token", state: "check" },
      { text: "File Type", state: "cross" },
      { text: "Virus Scan", state: "pending" },
    ],
  };

  it("reads and patches item-N text while preserving item state", () => {
    expect(elementTextOf("item-1", props)).toBe("File Type");
    const patch = buildArrayPatch("item-1", props, "File Size Limit");
    expect(patch).toEqual({
      items: [
        { text: "Auth Token", state: "check" },
        { text: "File Size Limit", state: "cross" },
        { text: "Virus Scan", state: "pending" },
      ],
    });
  });

  it("resolves checklist item state for item-N on ValidationChecklist cues", () => {
    const cue: SceneCue = {
      id: "added-1",
      kind: "added",
      component: "ValidationChecklist",
      layout: "blurred-behind",
      props,
      startSec: 1,
      endSec: 4,
    };
    expect(resolveChecklistItemState(cue, "item-0")?.value).toBe("check");
    expect(resolveChecklistItemState(cue, "item-1")?.value).toBe("cross");
    expect(resolveChecklistItemState(cue, "item-2")?.value).toBe("pending");
    expect(resolveChecklistItemState(cue, "title")).toBeNull();
    expect(resolveChecklistItemState({ ...cue, component: "BulletList" }, "item-0")).toBeNull();
  });
});
