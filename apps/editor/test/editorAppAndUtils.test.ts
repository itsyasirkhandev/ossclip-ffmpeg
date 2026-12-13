// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { App } from "../src/App";
import { transportReduce } from "../src/transport";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("transportReduce", () => {
  it("climbs the forward ladder on L and resets to 1x when stopped or reversing", () => {
    const start = transportReduce({ rate: 1, playing: false }, "L");
    expect(start).toEqual({ rate: 1, playing: true });
    const faster = transportReduce(start, "L");
    expect(faster).toEqual({ rate: 1.5, playing: true });
    const max = transportReduce({ rate: 4, playing: true }, "L");
    expect(max).toEqual({ rate: 4, playing: true });
    const flipped = transportReduce({ rate: -2, playing: true }, "L");
    expect(flipped).toEqual({ rate: 1, playing: true });
  });

  it("climbs the reverse ladder on J and settles to 1x toggle on K", () => {
    const rev1 = transportReduce({ rate: 1, playing: false }, "J");
    expect(rev1).toEqual({ rate: -1, playing: true });
    const rev2 = transportReduce(rev1, "J");
    expect(rev2).toEqual({ rate: -1.5, playing: true });
    const paused = transportReduce(rev2, "K");
    expect(paused).toEqual({ rate: 1, playing: false });
    const resumed = transportReduce(paused, "K");
    expect(resumed).toEqual({ rate: 1, playing: true });
  });
});

describe("App bootstrap", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders the error state with retry action when /api/production fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("server offline", { status: 500 })),
    );
    await act(async () => {
      root.render(React.createElement(App));
    });
    expect(container.textContent).toContain("Try again");
  });
});
