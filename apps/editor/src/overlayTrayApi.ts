import { resolveEditorAssetUrl } from "./appTypes";
import type { OverlayEntrySnapshot } from "@clipyk/core/browser";
import type { LibraryEntryMeta, LibraryPreview, PasteSource } from "./overlayTrayModel";

export type IconifyScope = "logos" | "all";

export interface IconifyIconItem {
  id: string;
  prefix: string;
  name: string;
  displayName: string;
  collectionName: string;
  hasPalette: boolean;
}

export type NewOverlaySource =
  | PasteSource
  | { data: string; mimeType: string }
  | { iconify: { id: string; color?: string; bg?: string } };

const sendJson = (url: string, method: "POST" | "PATCH", body: unknown): Promise<Response> =>
  fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const errorOf = async (res: Response): Promise<string> => {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `request failed (${res.status})`;
};

async function sendJsonEntry<T>(
  url: string,
  method: "POST" | "PATCH",
  payload: unknown,
): Promise<T> {
  const res = await sendJson(url, method, payload);
  if (!res.ok) throw new Error(await errorOf(res));
  const body = (await res.json()) as { entry: T };
  return body.entry;
}

export function iconifySvgPreviewUrl(id: string, color?: string, bg?: string): string {
  const params = new URLSearchParams({ id });
  if (color) params.set("color", color);
  if (bg) params.set("bg", bg);
  return resolveEditorAssetUrl(`/api/iconify/svg?${params.toString()}`);
}

export async function searchIconifyIcons(
  query: string,
  scope: IconifyScope,
  limit = 36,
): Promise<{ icons: IconifyIconItem[]; total: number }> {
  const params = new URLSearchParams({ q: query, scope, limit: String(limit) });
  const res = await fetch(`/api/iconify/search?${params.toString()}`);
  if (!res.ok) throw new Error(await errorOf(res));
  return (await res.json()) as { icons: IconifyIconItem[]; total: number };
}

export async function fetchOverlayLibrary(): Promise<LibraryEntryMeta[]> {
  const res = await fetch("/api/library");
  if (!res.ok) throw new Error(await errorOf(res));
  const body = (await res.json()) as { entries: LibraryEntryMeta[] };
  return body.entries;
}

export async function fetchOverlayPreview(source: NewOverlaySource): Promise<LibraryPreview> {
  const res = await sendJson("/api/library/preview", "POST", { source });
  if (!res.ok) throw new Error(await errorOf(res));
  return (await res.json()) as LibraryPreview;
}

export function addLibraryOverlay(payload: {
  name: string;
  aliases?: string[];
  kind?: "logo" | "image" | "gif";
  source: NewOverlaySource | { candidate: { suggestion: string; n: number } };
}): Promise<LibraryEntryMeta> {
  return sendJsonEntry<LibraryEntryMeta>("/api/library", "POST", payload);
}

export function stageOverlayEntry(entryId: string): Promise<OverlayEntrySnapshot> {
  return sendJsonEntry<OverlayEntrySnapshot>("/api/overlays/stage", "POST", { entryId });
}

export function updateLibraryOverlay(payload: {
  id: string;
  name: string;
  aliases?: string[];
  kind: "logo" | "image" | "gif";
  look?: "overlay" | "card" | null;
  sound?: string | null;
  bg?: string | null;
  color?: string;
}): Promise<LibraryEntryMeta> {
  return sendJsonEntry<LibraryEntryMeta>("/api/library/item", "PATCH", payload);
}

export async function deleteLibraryOverlay(id: string): Promise<void> {
  const params = new URLSearchParams({ id });
  const res = await fetch(`/api/library/item?${params.toString()}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await errorOf(res));
}
