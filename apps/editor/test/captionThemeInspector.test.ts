// @vitest-environment jsdom
import React, { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  defaultTheme,
  emptyOverrideDoc,
  type CaptionThemeId,
  type OverrideDoc,
} from "@ossclip/core/browser";
import { Inspector } from "../src/Inspector";
import { useEdits } from "../src/useEdits";
import { buildBaseLiveProduction } from "../src/useAppLiveMemos";
import type { RawRenderProps } from "../src/appTypes";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
});

function setSelectValue(select: HTMLSelectElement, value: string): void {
  const proto = Object.getPrototypeOf(select);
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  descriptor?.set?.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function CaptionThemeHarness({
  baseCaptionTheme,
  onDocChange,
}: {
  baseCaptionTheme?: CaptionThemeId;
  onDocChange?: (doc: OverrideDoc) => void;
}) {
  const edits = useEdits();
  useEffect(() => {
    onDocChange?.(edits.doc);
  }, [edits.doc, onDocChange]);
  return React.createElement(Inspector, {
    selection: null,
    cue: null,
    frame: { width: 1080, height: 1920 },
    allSceneIds: [],
    edits,
    onSelect: vi.fn(),
    resolvedTheme: defaultTheme,
    onVideoPreview: vi.fn(),
    baseCaptionTheme,
  });
}

describe("Inspector — global Caption theme selector", () => {
  it("renders caption-theme-select with accessible label and all 5 presets, writing and deleting doc.captionTheme cleanly", async () => {
    let doc: OverrideDoc | undefined;
    await act(async () => {
      root.render(
        React.createElement(CaptionThemeHarness, {
          onDocChange: (d) => {
            doc = d;
          },
        }),
      );
    });
    const select = container.querySelector<HTMLSelectElement>(
      '[data-testid="caption-theme-select"]',
    );
    expect(select).not.toBeNull();
    expect(select!.getAttribute("aria-label")).toBe("Caption theme");
    const labelEl = container.querySelector<HTMLLabelElement>('label[for="caption-theme-select"]');
    expect(labelEl?.textContent).toBe("Caption theme");
    expect(Array.from(select!.options).map((o) => o.value)).toEqual([
      "default",
      "founder",
      "punch",
      "boxed",
      "minimal",
      "creator",
    ]);
    expect(select!.value).toBe("default");
    expect(doc && "captionTheme" in doc).toBe(false);

    await act(async () => setSelectValue(select!, "punch"));
    expect(doc?.captionTheme).toBe("punch");
    expect(select!.value).toBe("punch");

    await act(async () => setSelectValue(select!, "default"));
    expect(doc && "captionTheme" in doc).toBe(false);
    expect(select!.value).toBe("default");
  });

  it("allows overriding a non-default baseCaptionTheme back to 'default' and clearing when matching baseCaptionTheme", async () => {
    let doc: OverrideDoc | undefined;
    await act(async () => {
      root.render(
        React.createElement(CaptionThemeHarness, {
          baseCaptionTheme: "founder",
          onDocChange: (d) => {
            doc = d;
          },
        }),
      );
    });
    const select = container.querySelector<HTMLSelectElement>(
      '[data-testid="caption-theme-select"]',
    );
    expect(select).not.toBeNull();
    expect(select!.value).toBe("founder");
    expect(doc && "captionTheme" in doc).toBe(false);

    await act(async () => setSelectValue(select!, "default"));
    expect(doc?.captionTheme).toBe("default");
    expect(select!.value).toBe("default");

    await act(async () => setSelectValue(select!, "founder"));
    expect(doc && "captionTheme" in doc).toBe(false);
    expect(select!.value).toBe("founder");
  });
});

describe("buildBaseLiveProduction — captionTheme threading", () => {
  const baseRenderProps: RawRenderProps = {
    videoFileName: "video.mp4",
    spans: [{ srcIn: 0, srcOut: 10, outIn: 0, outOut: 10 }],
    captionLines: [],
    sceneCues: [],
    theme: defaultTheme,
    settings: { width: 1080, height: 1920, fps: 30 },
    outputDurationSec: 10,
  };

  it("prefers doc.captionTheme over baseCaptionTheme and captionTheme", () => {
    const base = buildBaseLiveProduction({
      renderProps: { ...baseRenderProps, baseCaptionTheme: "founder", captionTheme: "minimal" },
      doc: { ...emptyOverrideDoc(), captionTheme: "boxed" },
      oldClockMap: null,
      videoPreview: null,
      graphicPreview: null,
      appliedCaptionLines: [],
    });
    expect(base.captionTheme).toBe("boxed");
  });

  it("falls back to baseCaptionTheme and then raw renderProps.captionTheme when doc.captionTheme is absent", () => {
    const fromBase = buildBaseLiveProduction({
      renderProps: { ...baseRenderProps, baseCaptionTheme: "founder", captionTheme: "minimal" },
      doc: emptyOverrideDoc(),
      oldClockMap: null,
      videoPreview: null,
      graphicPreview: null,
      appliedCaptionLines: [],
    });
    expect(fromBase.captionTheme).toBe("founder");

    const fromRaw = buildBaseLiveProduction({
      renderProps: { ...baseRenderProps, captionTheme: "punch" },
      doc: emptyOverrideDoc(),
      oldClockMap: null,
      videoPreview: null,
      graphicPreview: null,
      appliedCaptionLines: [],
    });
    expect(fromRaw.captionTheme).toBe("punch");
  });
});
