import type { OverlayEntrySnapshot } from "@ossclip/core/browser";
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
  | { iconify: { id: string; color?: string } };

const postJson = (url: string, body: unknown): Promise<Response> =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const errorOf = async (res: Response): Promise<string> => {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `request failed (${res.status})`;
};

export function iconifySvgPreviewUrl(id: string, color?: string): string {
  const params = new URLSearchParams({ id });
  if (color) params.set("color", color);
  return `/api/iconify/svg?${params.toString()}`;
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
  const res = await postJson("/api/library/preview", { source });
  if (!res.ok) throw new Error(await errorOf(res));
  return (await res.json()) as LibraryPreview;
}

export async function addLibraryOverlay(payload: {
  name: string;
  aliases?: string[];
  kind?: "logo" | "image" | "gif";
  source: NewOverlaySource | { candidate: { suggestion: string; n: number } };
}): Promise<LibraryEntryMeta> {
  const res = await postJson("/api/library", payload);
  if (!res.ok) throw new Error(await errorOf(res));
  const body = (await res.json()) as { entry: LibraryEntryMeta };
  return body.entry;
}

export async function stageOverlayEntry(entryId: string): Promise<OverlayEntrySnapshot> {
  const res = await postJson("/api/overlays/stage", { entryId });
  if (!res.ok) throw new Error(await errorOf(res));
  const body = (await res.json()) as { entry: OverlayEntrySnapshot };
  return body.entry;
}
