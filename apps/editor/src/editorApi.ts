import type React from "react";

export async function fetchJsonResponse<T>(
  url: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; body: T }> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { ok: false, status: res.status, body: body as T };
  }
  const body = (await res.json()) as T;
  return { ok: true, status: res.status, body };
}

export function attachWindowDragListeners(
  onMove: (e: MouseEvent) => void,
  onUp: (e: MouseEvent) => void,
): () => void {
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
  return () => {
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
  };
}

export function handleInlineEditKeyDown(
  e: React.KeyboardEvent<HTMLInputElement>,
  onCancel: () => void,
): void {
  if (e.key === "Enter") {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.currentTarget.blur();
  }
  if (e.key === "Escape") onCancel();
}

export function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function runAbortableEffect(fn: (signal: AbortSignal) => Promise<void>): () => void {
  const controller = new AbortController();
  void fn(controller.signal);
  return () => controller.abort();
}

export function onImeSafeEnter(e: React.KeyboardEvent, action: () => void): void {
  if (e.key !== "Enter") return;
  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  action();
}
