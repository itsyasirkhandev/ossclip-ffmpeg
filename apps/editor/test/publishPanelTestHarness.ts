import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, vi } from "vitest";
import { PublishPanel } from "../src/PublishPanel";
import type { PublishInfo } from "../src/publishPanelUtils";

export const READY_PUBLISH_INFO: PublishInfo = {
  configured: true,
  reachable: true,
  packAvailable: true,
  outPathExists: true,
  receipt: null,
  integrations: [
    { id: "a", provider: "linkedin", name: "Ahsan", caption: "authored linkedin post" },
    { id: "p", provider: "linkedin-page", name: "Code with Ahsan", caption: "authored linkedin post" },
    { id: "b", provider: "x", name: "Ahsan", caption: "short x post" },
  ],
};

export function stubPublishGet(info: PublishInfo): void {
  global.fetch = vi.fn(async () => ({
    ok: true,
    json: async () => info,
  })) as unknown as typeof fetch;
}

export function usePublishPanelHarness() {
  let container!: HTMLDivElement;
  let root!: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  const mount = async (): Promise<void> => {
    await act(async () => {
      root.render(React.createElement(PublishPanel, { onClose: () => {} }));
    });
    for (let i = 0; i < 10 && container.querySelectorAll("[data-testid]").length < 2; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  };

  return {
    getContainer: () => container,
    mount,
  };
}
