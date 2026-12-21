import type React from "react";
import { useLayoutEffect, useRef, useState } from "react";

export interface PopoverRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PopoverSize {
  width: number;
  height: number;
}

export interface PopoverPositionInput {
  anchor: PopoverRect;
  popover: PopoverSize;
  viewport: PopoverSize;
  preferredSide?: "below" | "above";
  align?: "start" | "center";
  margin?: number;
  gap?: number;
}

export interface PopoverPositionResult {
  left: number;
  top: number;
  maxWidth: number;
  maxHeight: number;
  placement: "below" | "above" | "clamped";
  transformOrigin: string;
}

export const MANUAL_POPOVER_ATTR = { popover: "manual" } as Record<string, string>;

function resolveHorizontalPosition(
  anchor: PopoverRect,
  effectiveWidth: number,
  viewportWidth: number,
  align: "start" | "center",
  margin: number,
): number {
  const wantedLeft =
    align === "center" ? anchor.left + anchor.width / 2 - effectiveWidth / 2 : anchor.left;
  const maxLeft = Math.max(margin, viewportWidth - margin - effectiveWidth);
  return Math.round(Math.max(margin, Math.min(wantedLeft, maxLeft)));
}

function trySidePlacement(
  side: "below" | "above",
  belowTop: number,
  aboveTop: number,
  popoverHeight: number,
  effectiveHeight: number,
  viewportHeight: number,
  margin: number,
): { top: number; placement: "below" | "above" } | null {
  if (side === "below") {
    const fits = belowTop >= margin && belowTop + popoverHeight <= viewportHeight - margin;
    return fits ? { top: Math.round(belowTop), placement: "below" } : null;
  }
  const fits = aboveTop >= margin && aboveTop + effectiveHeight <= viewportHeight - margin;
  return fits && popoverHeight <= effectiveHeight
    ? { top: Math.round(aboveTop), placement: "above" }
    : null;
}

function resolveVerticalPosition(
  anchor: PopoverRect,
  popoverHeight: number,
  effectiveHeight: number,
  viewportHeight: number,
  preferredSide: "below" | "above",
  margin: number,
  gap: number,
): { top: number; placement: PopoverPositionResult["placement"] } {
  const belowTop = anchor.top + anchor.height + gap;
  const aboveTop = anchor.top - gap - effectiveHeight;
  const secondarySide = preferredSide === "above" ? "below" : "above";

  const first = trySidePlacement(
    preferredSide,
    belowTop,
    aboveTop,
    popoverHeight,
    effectiveHeight,
    viewportHeight,
    margin,
  );
  if (first) return first;

  const second = trySidePlacement(
    secondarySide,
    belowTop,
    aboveTop,
    popoverHeight,
    effectiveHeight,
    viewportHeight,
    margin,
  );
  if (second) return second;

  const maxTop = Math.max(margin, viewportHeight - margin - effectiveHeight);
  const spaceAbove = anchor.top - gap - margin;
  const spaceBelow = viewportHeight - margin - belowTop;
  const target =
    preferredSide === "above" && spaceAbove >= spaceBelow ? margin : Math.min(belowTop, maxTop);
  return {
    top: Math.round(Math.max(margin, Math.min(target, maxTop))),
    placement: "clamped",
  };
}

export function computePopoverPosition(input: PopoverPositionInput): PopoverPositionResult {
  const margin = input.margin ?? 8;
  const gap = input.gap ?? 8;
  const preferredSide = input.preferredSide ?? "below";
  const align = input.align ?? "start";

  const maxWidth = Math.max(120, input.viewport.width - margin * 2);
  const maxHeight = Math.max(80, input.viewport.height - margin * 2);
  const effectiveWidth = Math.min(input.popover.width, maxWidth);
  const effectiveHeight = Math.min(input.popover.height, maxHeight);

  const left = resolveHorizontalPosition(
    input.anchor,
    effectiveWidth,
    input.viewport.width,
    align,
    margin,
  );
  const { top, placement } = resolveVerticalPosition(
    input.anchor,
    input.popover.height,
    effectiveHeight,
    input.viewport.height,
    preferredSide,
    margin,
    gap,
  );

  const originY = placement === "above" ? "bottom" : "top";
  const originX = align === "center" ? "center" : "left";

  return {
    left,
    top,
    maxWidth,
    maxHeight,
    placement,
    transformOrigin: `${originY} ${originX}`,
  };
}

type TopLayerPopoverElement = HTMLElement & {
  showPopover: () => void;
  hidePopover?: () => void;
};

function isTopLayerPopover(el: HTMLElement | null): el is TopLayerPopoverElement {
  return el !== null && typeof (el as Partial<TopLayerPopoverElement>).showPopover === "function";
}

function applyTopLayerPopoverState(popover: TopLayerPopoverElement, open: boolean): void {
  if (open === popover.matches(":popover-open")) return;
  if (open) popover.showPopover();
  else if (popover.hidePopover) popover.hidePopover();
}

function syncTopLayerPopover(el: HTMLElement | null, open: boolean): void {
  if (!isTopLayerPopover(el)) return;
  try {
    applyTopLayerPopoverState(el, open);
  } catch {
    // Ignore environments without full top-layer support (e.g. partial mocks).
  }
}

export function topLayerPopoverStyle(
  pos: PopoverPositionResult | null,
  base: React.CSSProperties,
  maxHeightOverride?: number,
): React.CSSProperties {
  return {
    ...base,
    left: pos ? pos.left : 8,
    top: pos ? pos.top : 8,
    maxWidth: pos ? pos.maxWidth : "calc(100vw - 16px)",
    maxHeight: maxHeightOverride ?? (pos ? pos.maxHeight : "calc(100vh - 16px)"),
    overflowY: "auto",
    overscrollBehavior: "contain",
    boxSizing: "border-box",
    visibility: pos ? "visible" : "hidden",
    ["--transform-origin" as string]: pos ? pos.transformOrigin : "top left",
  };
}

function depsChanged(prev: readonly unknown[], next: readonly unknown[]): boolean {
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function remeasureIfOpen<T extends HTMLElement>(
  open: boolean,
  el: T | null,
  measure: (el: T) => PopoverPositionResult | null,
  setPos: (pos: PopoverPositionResult) => void,
): void {
  if (!open || !el) return;
  const next = measure(el);
  if (next) setPos(next);
}

export function usePopoverMeasure<T extends HTMLElement>(
  elRef: React.RefObject<T | null>,
  options: {
    open: boolean;
    topLayer?: boolean;
    listenScroll?: boolean;
    measure: (el: T) => PopoverPositionResult | null;
  },
  deps: readonly unknown[],
): PopoverPositionResult | null {
  const [pos, setPos] = useState<PopoverPositionResult | null>(null);
  const measureRef = useRef(options.measure);
  const prevDepsRef = useRef<readonly unknown[]>(deps);
  useLayoutEffect(() => {
    measureRef.current = options.measure;
  });

  useLayoutEffect(() => {
    const el = elRef.current;
    if (options.topLayer) {
      syncTopLayerPopover(el, options.open);
    }
    if (!options.open) {
      setPos(null);
      return undefined;
    }
    const update = () => {
      const target = elRef.current;
      if (!target) return;
      const next = measureRef.current(target);
      if (next) setPos(next);
    };
    update();
    window.addEventListener("resize", update);
    if (options.listenScroll) {
      window.addEventListener("scroll", update, true);
    }
    const observer = typeof ResizeObserver === "function" && el ? new ResizeObserver(update) : null;
    observer?.observe(el!);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      if (options.listenScroll) {
        window.removeEventListener("scroll", update, true);
      }
      if (options.topLayer) {
        syncTopLayerPopover(el, false);
      }
    };
  }, [elRef, options.open, options.topLayer, options.listenScroll]);

  useLayoutEffect(() => {
    if (!depsChanged(prevDepsRef.current, deps)) return;
    prevDepsRef.current = deps;
    remeasureIfOpen(options.open, elRef.current, measureRef.current, setPos);
  }, [deps, elRef, options.open]);

  return pos;
}
