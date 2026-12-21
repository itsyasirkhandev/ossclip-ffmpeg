import React, { useRef, useState } from "react";
import { previewSound } from "./inspectorHelpers";
import { button, numberInput, textInput } from "./inspectorTypes";
import { ModalShell } from "./ModalShell";
import type { SfxLibrarySound } from "./sfxLane";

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
    reader.addEventListener("load", () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      const comma = res.indexOf(",");
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    });
    reader.addEventListener("error", () => reject(new Error("Failed to read audio file")));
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
  const [whenInvalid, setWhenInvalid] = useState(false);
  const [gain, setGain] = useState(String(sound.gain));
  const [tags, setTags] = useState(() => sound.tags.join(", "));
  const whenInputRef = useRef<HTMLInputElement | null>(null);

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
      <div
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
      >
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
            onClick={() => {
              setEditing((v) => !v);
              setWhenInvalid(false);
            }}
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
            ref={whenInputRef}
            type="text"
            aria-label={`When to use ${sound.id}`}
            aria-invalid={whenInvalid || undefined}
            value={whenToUse}
            placeholder="e.g. Dramatic zoom on a big reveal"
            onChange={(e) => {
              setWhenToUse(e.target.value);
              if (whenInvalid && e.target.value.trim()) setWhenInvalid(false);
            }}
            style={{ ...textInput, width: "100%" }}
          />
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <label
              style={{
                fontSize: 11,
                color: "#9A9AA3",
                display: "flex",
                alignItems: "center",
                gap: 4,
              }}
            >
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
              style={{ ...textInput, flex: 1, minWidth: 0 }}
            />
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                if (!whenToUse.trim()) {
                  setWhenInvalid(true);
                  whenInputRef.current?.focus();
                  return;
                }
                setWhenInvalid(false);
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

type SfxInvalidField = "file" | "id" | "when";

const srOnlyAlertStyle: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  pointerEvents: "none",
};

function validateNewSfxInput(
  file: File | null,
  rawId: string,
  whenToUse: string,
): { field: SfxInvalidField; message: string } | { cleanId: string; chosenFile: File } {
  if (!file) return { field: "file", message: "Choose an audio file (.mp3, .wav, .ogg, .m4a)." };
  const cleanId = slugifySfxId(rawId || file.name);
  if (!cleanId)
    return { field: "id", message: "Enter a valid sound ID (letters, numbers, hyphens)." };
  if (!whenToUse.trim())
    return { field: "when", message: "Describe when the AI should pick this sound." };
  return { cleanId, chosenFile: file };
}

async function fetchSfxLibrary(): Promise<SfxLibrarySound[] | null> {
  const res = await fetch("/api/sfx/library");
  if (!res.ok) return null;
  const body = (await res.json()) as { sounds?: SfxLibrarySound[] };
  return body.sounds ?? [];
}

async function patchSfxSound(
  soundId: string,
  whenToUse: string,
  gain: number,
  tags: string[],
): Promise<void> {
  const res = await fetch("/api/sfx/library", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: soundId, whenToUse, gain, tags }),
  });
  await throwIfNotOk(res, "Failed to update sound");
}

async function deleteSfxSound(soundId: string): Promise<void> {
  const res = await fetch(`/api/sfx/library?id=${encodeURIComponent(soundId)}`, {
    method: "DELETE",
  });
  await throwIfNotOk(res, "Failed to delete sound");
}

async function postNewSfx(
  cleanId: string,
  chosenFile: File,
  whenToUse: string,
  tags: string,
  gain: string,
): Promise<void> {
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
}

function invalidAttr(
  invalidField: SfxInvalidField | null,
  target: SfxInvalidField,
): true | undefined {
  return invalidField === target ? true : undefined;
}

const SfxAddForm: React.FC<{
  busy: boolean;
  invalidField: SfxInvalidField | null;
  fileInputRef: React.RefObject<HTMLInputElement>;
  idInputRef: React.RefObject<HTMLInputElement>;
  whenInputRef: React.RefObject<HTMLInputElement>;
  id: string;
  whenToUse: string;
  tags: string;
  gain: string;
  onFileChange: (file: File | null) => void;
  onIdChange: (v: string) => void;
  onWhenChange: (v: string) => void;
  setTags: (v: string) => void;
  setGain: (v: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}> = ({
  busy,
  invalidField,
  fileInputRef,
  idInputRef,
  whenInputRef,
  id,
  whenToUse,
  tags,
  gain,
  onFileChange,
  onIdChange,
  onWhenChange,
  setTags,
  setGain,
  onSubmit,
}) => (
  <form
    onSubmit={onSubmit}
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
    <div style={{ fontSize: 11, fontWeight: 600, color: "#C9C9D4" }}>Add sound effect</div>
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      <input
        ref={fileInputRef}
        type="file"
        aria-label="Audio file"
        aria-invalid={invalidAttr(invalidField, "file")}
        accept="audio/*"
        data-testid="sfx-upload-file"
        onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
        style={{ fontSize: 11, color: "#C9C9D4", flex: 1, minWidth: 0 }}
      />
      <input
        ref={idInputRef}
        type="text"
        aria-label="Sound ID"
        aria-invalid={invalidAttr(invalidField, "id")}
        value={id}
        placeholder="e.g. whoosh-in"
        data-testid="sfx-upload-id"
        onChange={(e) => onIdChange(e.target.value)}
        style={{ ...textInput, width: 150, minWidth: 0 }}
      />
    </div>
    <input
      ref={whenInputRef}
      type="text"
      aria-label="When AI should pick this sound"
      aria-invalid={invalidAttr(invalidField, "when")}
      value={whenToUse}
      placeholder="e.g. Dramatic zoom on a big reveal"
      data-testid="sfx-upload-when"
      onChange={(e) => onWhenChange(e.target.value)}
      style={{ ...textInput, width: "100%" }}
    />
    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <input
        type="text"
        aria-label="New sound tags"
        value={tags}
        placeholder="Tags (e.g. viral)"
        onChange={(e) => setTags(e.target.value)}
        style={{ ...textInput, flex: 1, minWidth: 0 }}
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
);

function useSfxManagerState(onChanged: (sounds: SfxLibrarySound[]) => void) {
  const [id, setId] = useState("");
  const [whenToUse, setWhenToUse] = useState("");
  const [tags, setTags] = useState("viral");
  const [gain, setGain] = useState("0.9");
  const fileRef = useRef<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const idInputRef = useRef<HTMLInputElement | null>(null);
  const whenInputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<SfxInvalidField | null>(null);

  const clearInvalidIf = (field: SfxInvalidField, valid: boolean) => {
    if (invalidField === field && valid) {
      setInvalidField(null);
      setError(null);
    }
  };
  const refreshLibrary = async () => {
    const sounds = await fetchSfxLibrary();
    if (sounds) onChanged(sounds);
  };
  const runAction = async (fn: () => Promise<void>, fallbackErr: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refreshLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : fallbackErr);
    } finally {
      setBusy(false);
    }
  };
  const handleFileChange = (chosen: File | null) => {
    fileRef.current = chosen;
    if (chosen && !id) setId(slugifySfxId(chosen.name));
    clearInvalidIf("file", Boolean(chosen));
  };
  const handleIdChange = (val: string) => {
    setId(val);
    clearInvalidIf("id", Boolean(slugifySfxId(val)));
  };
  const handleWhenChange = (val: string) => {
    setWhenToUse(val);
    clearInvalidIf("when", Boolean(val.trim()));
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const check = validateNewSfxInput(fileRef.current, id, whenToUse);
    if ("field" in check) {
      setInvalidField(check.field);
      setError(check.message);
      ({ file: fileInputRef, id: idInputRef, when: whenInputRef })[check.field].current?.focus();
      return;
    }
    setInvalidField(null);
    await runAction(async () => {
      await postNewSfx(check.cleanId, check.chosenFile, whenToUse, tags, gain);
      setId("");
      setWhenToUse("");
      fileRef.current = null;
      if (fileInputRef.current) fileInputRef.current.value = "";
    }, "Failed to add sound");
  };

  return {
    id,
    whenToUse,
    tags,
    gain,
    setTags,
    setGain,
    fileInputRef,
    idInputRef,
    whenInputRef,
    busy,
    error,
    invalidField,
    handleFileChange,
    handleIdChange,
    handleWhenChange,
    handleAdd,
    handleUpdate: (soundId: string, nextWhenToUse: string, nextGain: number, nextTags: string[]) =>
      runAction(
        () => patchSfxSound(soundId, nextWhenToUse, nextGain, nextTags),
        "Failed to update sound",
      ),
    handleDelete: (soundId: string) =>
      runAction(() => deleteSfxSound(soundId), "Failed to delete sound"),
  };
}

export const SfxManagerModal: React.FC<{
  library: readonly SfxLibrarySound[];
  onClose: () => void;
  onChanged: (sounds: SfxLibrarySound[]) => void;
}> = ({ library, onClose, onChanged }) => {
  const s = useSfxManagerState(onChanged);

  return (
    <ModalShell
      testId="sfx-manager-modal"
      onClose={onClose}
      title={`Manage sound effects (${library.length})`}
      width={560}
      layout="flex"
      panelStyle={{ maxWidth: "95vw", maxHeight: "82dvh", gap: 10, padding: 16 }}
    >
      <SfxAddForm
        busy={s.busy}
        invalidField={s.invalidField}
        fileInputRef={s.fileInputRef}
        idInputRef={s.idInputRef}
        whenInputRef={s.whenInputRef}
        id={s.id}
        whenToUse={s.whenToUse}
        tags={s.tags}
        gain={s.gain}
        onFileChange={s.handleFileChange}
        onIdChange={s.handleIdChange}
        onWhenChange={s.handleWhenChange}
        setTags={s.setTags}
        setGain={s.setGain}
        onSubmit={(e) => void s.handleAdd(e)}
      />

      <div role="alert" style={s.error ? { fontSize: 11, color: "#F87171" } : srOnlyAlertStyle}>
        {s.error ?? ""}
      </div>

      <div
        style={{
          overflowY: "auto",
          maxHeight: 340,
          paddingRight: 4,
          overscrollBehavior: "contain",
        }}
      >
        {library.map((sound) => (
          <SfxRowEditor
            key={sound.id}
            sound={sound}
            busy={s.busy}
            onSave={s.handleUpdate}
            onDelete={s.handleDelete}
          />
        ))}
      </div>
    </ModalShell>
  );
};
