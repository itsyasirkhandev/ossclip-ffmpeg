import React, { useRef, useState } from "react";
import { previewSound } from "./inspectorHelpers";
import { button, numberInput, textInput } from "./inspectorTypes";
import type { SfxLibrarySound } from "./sfxLane";

const backdropStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 60,
  background: "rgba(0, 0, 0, 0.65)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
};

const dialogStyle: React.CSSProperties = {
  width: 560,
  maxWidth: "95vw",
  maxHeight: "82vh",
  display: "flex",
  flexDirection: "column",
  gap: 10,
  background: "#16161C",
  border: "1px solid #2E2E3A",
  borderRadius: 10,
  padding: 16,
  color: "#EDEDF2",
  boxShadow: "0 20px 60px rgba(0,0,0,0.6)",
};


async function throwIfNotOk(res: Response, fallback: string): Promise<void> {
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  throw new Error(body?.error ?? `${fallback} (${res.status})`);
}

function slugifySfxId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseTags(raw: string): string[] {
  return raw
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      const comma = res.indexOf(",");
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error("Failed to read audio file"));
    reader.readAsDataURL(file);
  });
}

const SfxRowEditor: React.FC<{
  sound: SfxLibrarySound;
  busy: boolean;
  onSave: (id: string, whenToUse: string, gain: number, tags: string[]) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}> = ({ sound, busy, onSave, onDelete }) => {
  const [editing, setEditing] = useState(false);
  const [whenToUse, setWhenToUse] = useState(sound.whenToUse);
  const [gain, setGain] = useState(String(sound.gain));
  const [tags, setTags] = useState(() => sound.tags.join(", "));

  return (
    <div
      data-testid={`sfx-manage-row-${sound.id}`}
      style={{
        borderTop: "1px solid #262630",
        padding: "8px 0",
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 700, fontFamily: "ui-monospace, monospace" }}>
            {sound.id}{" "}
            {sound.tags.map((t) => (
              <span
                key={t}
                style={{
                  marginLeft: 4,
                  padding: "1px 5px",
                  borderRadius: 4,
                  background: "#23232E",
                  color: t === "meme" ? "#F59E0B" : "#93C5FD",
                  fontSize: 10,
                  fontWeight: 500,
                }}
              >
                {t}
              </span>
            ))}
          </div>
          {!editing ? (
            <div style={{ fontSize: 11, color: "#A2A2B0", marginTop: 2 }}>{sound.whenToUse}</div>
          ) : null}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            aria-label={`Preview ${sound.id}`}
            onClick={() => previewSound(sound.id)}
            style={{ ...button, width: "auto", padding: "3px 8px", fontSize: 11 }}
          >
            ▸
          </button>
          <button
            type="button"
            data-testid={`sfx-edit-${sound.id}`}
            disabled={busy}
            onClick={() => setEditing((v) => !v)}
            style={{ ...button, width: "auto", padding: "3px 8px", fontSize: 11 }}
          >
            {editing ? "Close" : "Edit"}
          </button>
          <button
            type="button"
            data-testid={`sfx-delete-${sound.id}`}
            disabled={busy}
            onClick={() => void onDelete(sound.id)}
            style={{
              ...button,
              width: "auto",
              padding: "3px 8px",
              fontSize: 11,
              color: "#F87171",
              borderColor: "#4B2226",
            }}
          >
            Delete
          </button>
        </div>
      </div>
      {editing ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingLeft: 4 }}>
          <input
            type="text"
            aria-label={`When to use ${sound.id}`}
            value={whenToUse}
            placeholder="When AI should use this sound"
            onChange={(e) => setWhenToUse(e.target.value)}
            style={{ ...textInput, width: "100%" }}
          />
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label style={{ fontSize: 11, color: "#9A9AA3", display: "flex", alignItems: "center", gap: 4 }}>
              Gain
              <input
                type="number"
                step="0.05"
                min="0"
                max="2"
                value={gain}
                onChange={(e) => setGain(e.target.value)}
                style={{ ...numberInput, width: 64 }}
              />
            </label>
            <input
              type="text"
              aria-label={`Tags for ${sound.id}`}
              value={tags}
              placeholder="Tags (comma-separated, e.g. viral)"
              onChange={(e) => setTags(e.target.value)}
              style={{ ...textInput, flex: 1 }}
            />
            <button
              type="button"
              disabled={busy || !whenToUse.trim()}
              onClick={async () => {
                const parsedGain = Number(gain);
                await onSave(
                  sound.id,
                  whenToUse.trim(),
                  Number.isFinite(parsedGain) ? parsedGain : sound.gain,
                  parseTags(tags),
                );
                setEditing(false);
              }}
              style={{
                ...button,
                width: "auto",
                padding: "4px 10px",
                fontSize: 11,
                borderColor: "#5B8CFF",
                color: "#93C5FD",
              }}
            >
              Save
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export const SfxManagerModal: React.FC<{
  library: readonly SfxLibrarySound[];
  onClose: () => void;
  onChanged: (sounds: SfxLibrarySound[]) => void;
}> = ({ library, onClose, onChanged }) => {
  const [id, setId] = useState("");
  const [whenToUse, setWhenToUse] = useState("");
  const [tags, setTags] = useState("viral");
  const [gain, setGain] = useState("0.9");
  const fileRef = useRef<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshLibrary = async () => {
    const res = await fetch("/api/sfx/library");
    if (res.ok) {
      const body = (await res.json()) as { sounds?: SfxLibrarySound[] };
      onChanged(body.sounds ?? []);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosenFile = fileRef.current;
    if (!chosenFile) {
      setError("Choose an audio file (.mp3, .wav, .ogg, .m4a).");
      return;
    }
    const cleanId = slugifySfxId(id || chosenFile.name);
    if (!cleanId) {
      setError("Enter a valid sound ID (letters, numbers, hyphens).");
      return;
    }
    if (!whenToUse.trim()) {
      setError("Describe when the AI should pick this sound.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const data = await fileToBase64(chosenFile);
      const extMatch = /\.[^.]+$/.exec(chosenFile.name);
      const res = await fetch("/api/sfx/library", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: cleanId,
          whenToUse: whenToUse.trim(),
          tags: parseTags(tags),
          gain: Number.isFinite(Number(gain)) ? Number(gain) : 0.9,
          data,
          ...(extMatch ? { ext: extMatch[0].toLowerCase() } : {}),
        }),
      });
      await throwIfNotOk(res, "Failed to add sound");
      setId("");
      setWhenToUse("");
      fileRef.current = null;
      if (fileInputRef.current) fileInputRef.current.value = "";
      await refreshLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add sound");
    } finally {
      setBusy(false);
    }
  };

  const handleUpdate = async (
    soundId: string,
    nextWhenToUse: string,
    nextGain: number,
    nextTags: string[],
  ) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/sfx/library", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: soundId,
          whenToUse: nextWhenToUse,
          gain: nextGain,
          tags: nextTags,
        }),
      });
      await throwIfNotOk(res, "Failed to update sound");
      await refreshLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update sound");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (soundId: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sfx/library?id=${encodeURIComponent(soundId)}`, {
        method: "DELETE",
      });
      await throwIfNotOk(res, "Failed to delete sound");
      await refreshLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete sound");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={backdropStyle} onClick={onClose}>
      <div
        data-testid="sfx-manager-modal"
        style={dialogStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong style={{ fontSize: 14 }}>Manage Sound Effects ({library.length})</strong>
          <button
            type="button"
            aria-label="Close sound effects manager"
            onClick={onClose}
            style={{ background: "none", border: "none", color: "#9A9AA3", cursor: "pointer", fontSize: 16 }}
          >
            ×
          </button>
        </div>

        <form
          onSubmit={(e) => void handleAdd(e)}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            padding: 10,
            borderRadius: 6,
            background: "#111116",
            border: "1px solid #262630",
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, color: "#C9C9D4" }}>Add New Sound Effect</div>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              ref={fileInputRef}
              type="file"
              aria-label="Audio file"
              accept="audio/*"
              data-testid="sfx-upload-file"
              onChange={(e) => {
                const chosen = e.target.files?.[0] ?? null;
                fileRef.current = chosen;
                if (chosen && !id) setId(slugifySfxId(chosen.name));
              }}
              style={{ fontSize: 11, color: "#C9C9D4", flex: 1 }}
            />
            <input
              type="text"
              aria-label="Sound ID"
              value={id}
              placeholder="sound-id"
              data-testid="sfx-upload-id"
              onChange={(e) => setId(e.target.value)}
              style={{ ...textInput, width: 150 }}
            />
          </div>
          <input
            type="text"
            aria-label="When AI should pick this sound"
            value={whenToUse}
            placeholder="When AI should pick this sound (e.g. Dramatic zoom on a big reveal)"
            data-testid="sfx-upload-when"
            onChange={(e) => setWhenToUse(e.target.value)}
            style={{ ...textInput, width: "100%" }}
          />
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="text"
              aria-label="New sound tags"
              value={tags}
              placeholder="Tags (e.g. viral)"
              onChange={(e) => setTags(e.target.value)}
              style={{ ...textInput, flex: 1 }}
            />
            <input
              type="number"
              step="0.05"
              min="0"
              max="2"
              value={gain}
              aria-label="New sound gain"
              onChange={(e) => setGain(e.target.value)}
              style={{ ...numberInput, width: 64 }}
            />
            <button
              type="submit"
              data-testid="sfx-upload-submit"
              disabled={busy}
              style={{
                ...button,
                width: "auto",
                padding: "4px 12px",
                fontSize: 11,
                borderColor: "#5B8CFF",
                color: "#93C5FD",
              }}
            >
              {busy ? "Saving…" : "Add SFX"}
            </button>
          </div>
        </form>

        {error ? <div style={{ fontSize: 11, color: "#F87171" }}>{error}</div> : null}

        <div style={{ overflowY: "auto", maxHeight: 340, paddingRight: 4 }}>
          {library.map((sound) => (
            <SfxRowEditor
              key={sound.id}
              sound={sound}
              busy={busy}
              onSave={handleUpdate}
              onDelete={handleDelete}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
