// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LibraryManagerModal } from "../src/LibraryManagerModal";
import type { LibraryEntryMeta } from "../src/overlayTrayModel";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const INITIAL: LibraryEntryMeta[] = [
  { id: "react", names: ["React", "ReactJS"], kind: "logo", format: "svg" },
  { id: "party", names: ["Party"], kind: "gif", format: "gif" },
];

describe("LibraryManagerModal", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const realFetch = global.fetch;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    global.fetch = realFetch;
  });

  const find = <T extends HTMLElement>(testid: string): T | null =>
    container.querySelector<T>(`[data-testid="${testid}"]`);

  const type = async (testid: string, value: string) => {
    const el = find<HTMLInputElement>(testid)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  const click = async (testid: string) => {
    await act(async () => {
      find<HTMLElement>(testid)!.click();
    });
  };

  it("filters by kind, edits details, and removes items with confirmation", async () => {
    const calls: { url: string; method: string; body?: unknown }[] = [];
    global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      if (url === "/api/library" && method === "GET") {
        return { ok: true, status: 200, json: async () => ({ entries: INITIAL }) } as Response;
      }
      if (url === "/api/library/item" && method === "PATCH") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            entry: { id: "react", names: ["React 19", "React"], kind: "logo", look: "card", format: "svg" },
          }),
        } as Response;
      }
      if (url.startsWith("/api/library/item?") && method === "DELETE") {
        return { ok: true, status: 200, json: async () => ({ ok: true, id: "party" }) } as Response;
      }
      return { ok: false, status: 404, json: async () => ({ error: "no route" }) } as Response;
    }) as unknown as typeof fetch;

    await act(async () => {
      root.render(React.createElement(LibraryManagerModal, { onClose: vi.fn(), previewDelayMs: 0 }));
    });

    expect(find("library-row-react")).not.toBeNull();
    expect(find("library-row-party")).not.toBeNull();

    await click("library-filter-gif");
    expect(find("library-row-react")).toBeNull();
    expect(find("library-row-party")).not.toBeNull();

    await click("library-filter-all");
    await click("library-edit-btn-react");
    await type("library-edit-name", "React 19");
    await type("library-edit-aliases", "React");
    expect(find("library-edit-svg-colors")).not.toBeNull();
    await click("library-edit-bg-dark");
    await click("library-edit-tint-mint");
    await click("library-edit-save");

    expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({
      id: "react",
      name: "React 19",
      aliases: ["React"],
      kind: "logo",
    });
    expect(find("library-row-react")!.textContent).toContain("React 19");

    await click("library-delete-btn-party");
    await click("library-confirm-delete-party");
    expect(calls.some((c) => c.method === "DELETE" && c.url.includes("id=party"))).toBe(true);
    expect(find("library-row-party")).toBeNull();
  });
});
