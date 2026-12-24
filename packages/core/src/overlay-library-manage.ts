import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod/v4";
import { OverlayKindSchema, OverlayLookSchema } from "./schema";
import {
  LIBRARY_INDEX_FILE,
  LibraryAddError,
  dedupeEntryNames,
  insideDir,
  loadOverlayLibrary,
  readOrInitLibraryIndex,
  userLibraryDir,
  writeAtomic,
  type LibraryEntry,
  type LoadedLibraryEntry,
  type OverlayKind,
  type OverlayLook,
} from "./overlay-library";

const UpdateMetaSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(80),
  aliases: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  kind: OverlayKindSchema,
  look: OverlayLookSchema.nullable().optional(),
  sound: z.string().trim().min(1).nullable().optional(),
});

export interface LibraryEntryUpdate {
  name: string;
  aliases?: string[];
  kind: OverlayKind;
  look?: OverlayLook | null;
  sound?: string | null;
}

export async function updateLibraryEntry(
  id: string,
  patch: LibraryEntryUpdate,
  dir: string = userLibraryDir(),
): Promise<LoadedLibraryEntry> {
  const existing = loadOverlayLibrary(dir).entries.find((e) => e.id === id);
  if (!existing) throw new LibraryAddError(`no "${id}" in the library`);
  const parsed = UpdateMetaSchema.safeParse(patch);
  if (!parsed.success) {
    throw new LibraryAddError(parsed.error.issues.map((i) => i.message).join("; "));
  }
  const { name, aliases = [], kind, look, sound } = parsed.data;
  const indexPath = join(dir, LIBRARY_INDEX_FILE);
  const index = await readOrInitLibraryIndex(indexPath);
  const updated: LibraryEntry = {
    id: existing.id,
    file: existing.file,
    names: dedupeEntryNames(name, aliases),
    kind,
    ...(look !== undefined && look !== null ? { look } : {}),
    ...(sound !== undefined ? { sound } : {}),
  };
  const nextEntries = index.entries.slice();
  const idx = nextEntries.findIndex((e) => (e as { id?: unknown } | null)?.id === id);
  if (idx === -1) nextEntries.push(updated);
  else nextEntries[idx] = updated;
  await writeAtomic(
    indexPath,
    `${JSON.stringify({ ...index, entries: nextEntries }, null, 2)}\n`,
    dir,
  );
  return { ...updated, absPath: existing.absPath, format: existing.format };
}

export async function removeLibraryEntry(
  id: string,
  dir: string = userLibraryDir(),
): Promise<void> {
  const existing = loadOverlayLibrary(dir).entries.find((e) => e.id === id);
  if (!existing) throw new LibraryAddError(`no "${id}" in the library`);
  const indexPath = join(dir, LIBRARY_INDEX_FILE);
  const index = await readOrInitLibraryIndex(indexPath);
  const nextEntries = index.entries.filter((e) => (e as { id?: unknown } | null)?.id !== id);
  if (nextEntries.length !== index.entries.length) {
    await writeAtomic(
      indexPath,
      `${JSON.stringify({ ...index, entries: nextEntries }, null, 2)}\n`,
      dir,
    );
  }
  if (insideDir(dir, existing.file)) {
    await unlink(existing.absPath).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
}
