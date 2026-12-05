// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OverlayEntrySnapshot } from "@ossclip/core/browser";
import { OverlayTray } from "../src/OverlayTray";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SVG_B64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"></svg>').toString("base64");
const SNAP: OverlayEntrySnapshot = { id: "react", name: "React", names: ["React"], kind: "logo", ext: "svg" };

describe("OverlayTray Iconify tab", () => {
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

  const settle = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  };

  it("searches Iconify, previews a picked logo, and adds + stages it", async () => {
    const calls: { url: string; method: string; body?: unknown }[] = [];
    global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      if (url === "/api/library" && method === "GET") {
        return { ok: true, status: 200, json: async () => ({ entries: [] }) } as Response;
      }
      if (url.startsWith("/api/iconify/search?")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            total: 2,
            icons: [
              { id: "logos:react", prefix: "logos", name: "react", displayName: "React", collectionName: "SVG Logos", hasPalette: true },
              { id: "simple-icons:react", prefix: "simple-icons", name: "react", displayName: "React", collectionName: "Simple Icons", hasPalette: false },
            ],
          }),
        } as Response;
      }
      if (url === "/api/library/preview" && method === "POST") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ format: "svg", mimeType: "image/svg+xml", bytes: 64, data: SVG_B64 }),
        } as Response;
      }
      if (url === "/api/library" && method === "POST") {
        return {
          ok: true,
          status: 201,
          json: async () => ({ entry: { id: "react", names: ["React"], kind: "logo", format: "svg" } }),
        } as Response;
      }
      if (url === "/api/overlays/stage" && method === "POST") {
        return { ok: true, status: 200, json: async () => ({ entry: SNAP }) } as Response;
      }
      return { ok: false, status: 404, json: async () => ({ error: "no route" }) } as Response;
    }) as unknown as typeof fetch;

    const onStaged = vi.fn();
    await act(async () => {
      root.render(
        React.createElement(OverlayTray, {
          request: { mode: "add", word: 4 },
          onStaged,
          onClose: vi.fn(),
          previewDelayMs: 0,
        }),
      );
    });

    await click("overlay-tray-tab-iconify");
    expect(find("iconify-empty")).not.toBeNull();

    await type("iconify-search", "react");
    await settle();

    expect(find("iconify-item-logos:react")).not.toBeNull();
    expect(find("iconify-item-simple-icons:react")!.querySelector("img")!.getAttribute("src")).toContain(
      "color=%23FFFFFF",
    );

    await click("iconify-bg-white");
    await click("iconify-item-logos:react");
    await settle();

    const previewCall = calls.find((c) => c.url === "/api/library/preview");
    expect(previewCall?.body).toEqual({ source: { iconify: { id: "logos:react", bg: "#FFFFFF" } } });
    expect(find<HTMLInputElement>("overlay-tray-name")!.value).toBe("React");

    await click("overlay-tray-add");
    await settle();

    expect(onStaged).toHaveBeenCalledWith(SNAP);
  });
});
