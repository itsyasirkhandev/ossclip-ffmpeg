import React, { useCallback, useEffect, useRef, useState } from "react";
import { ModalShell } from "./ModalShell";
import { fetchJsonResponse, runAbortableEffect } from "./editorApi";
import { withStableKeys } from "@ossclip/core/browser";
import {
  angleLabel,
  chapterStampLabel,
  hashtagsFromLine,
  hashtagsToLine,
  NO_PACK_MESSAGE,
  TAGS_CHAR_LIMIT,
  tagsBudgetUsed,
  tagsFromLine,
  tagsToLine,
  TITLES_MAX,
  TITLES_MIN,
  type TitleAngle,
  type YoutubeChapterInfo,
  type YoutubeInfo,
} from "./youtubePanelUtils";

export interface YoutubePanelProps {
  onClose: () => void;
}

interface TitleEntry {
  id: number;
  text: string;
}

const YoutubeTitlesField: React.FC<{
  titles: TitleEntry[];
  titleAngles: TitleAngle[] | null;
  onChangeTitle: (id: number, value: string) => void;
  onRemoveTitle: (index: number) => void;
  onAddTitle: () => void;
}> = ({ titles, titleAngles, onChangeTitle, onRemoveTitle, onAddTitle }) => (
  <div style={{ marginTop: 16 }}>
    <div style={labelStyle}>
      Title options ({TITLES_MIN}–{TITLES_MAX}, up to 100 chars each)
    </div>
    {titles.map((entry, i) => (
      <div key={entry.id} style={titleRow}>
        {titleAngles?.[i] !== undefined ? (
          <span data-testid={`youtube-title-angle-${i}`} style={angleTag}>
            {angleLabel(titleAngles[i]!)}
          </span>
        ) : null}
        <input
          data-testid={`youtube-title-input-${i}`}
          aria-label={`Title option ${i + 1}`}
          type="text"
          maxLength={100}
          value={entry.text}
          onChange={(e) => onChangeTitle(entry.id, e.target.value)}
          style={textInput}
        />
        <button
          data-testid={`youtube-title-remove-${i}`}
          style={smallBtn}
          disabled={titles.length <= TITLES_MIN}
          onClick={() => onRemoveTitle(i)}
          aria-label={`Remove title ${i + 1}`}
        >
          ✕
        </button>
      </div>
    ))}
    <button
      data-testid="youtube-title-add"
      style={smallBtn}
      disabled={titles.length >= TITLES_MAX}
      onClick={onAddTitle}
    >
      + Add title
    </button>
  </div>
);

const YoutubeChaptersSection: React.FC<{ chapters: YoutubeChapterInfo[] }> = ({ chapters }) => (
  <div style={{ marginTop: 12 }}>
    <div style={labelStyle}>
      Chapters (read-only, embedded in the description on save/render)
    </div>
    <div data-testid="youtube-chapters" style={chaptersBox}>
      {withStableKeys(chapters, (c) => `${c.atSec}-${c.title}`).map(({ key, item: c }) => (
        <div key={key}>
          {chapterStampLabel(c.atSec)} {c.title}
        </div>
      ))}
    </div>
    <div style={footNote}>
      Timestamps are measured from the actual edit, so they are not hand-editable here; the
      .youtube.md splices them into the description's Timestamps block for you.
    </div>
  </div>
);

const YoutubeExtrasSection: React.FC<{
  hook60: string | null;
  linkedinPost: string | null;
  communityPost: string | null;
  onHook60: (v: string) => void;
  onLinkedinPost: (v: string) => void;
  onCommunityPost: (v: string) => void;
}> = ({ hook60, linkedinPost, communityPost, onHook60, onLinkedinPost, onCommunityPost }) => (
  <>
    {hook60 !== null ? (
      <div style={{ marginTop: 12 }}>
        <label htmlFor="youtube-hook60-input" style={labelStyle}>
          First-60s hook strategy (internal note, never uploaded)
        </label>
        <textarea
          id="youtube-hook60-input"
          data-testid="youtube-hook60-input"
          value={hook60}
          onChange={(e) => onHook60(e.target.value)}
          rows={3}
          style={{ ...textInput, resize: "vertical" }}
        />
      </div>
    ) : null}
    {linkedinPost !== null ? (
      <div style={{ marginTop: 12 }}>
        <label htmlFor="youtube-linkedin-input" style={labelStyle}>
          LinkedIn post
        </label>
        <textarea
          id="youtube-linkedin-input"
          data-testid="youtube-linkedin-input"
          value={linkedinPost}
          onChange={(e) => onLinkedinPost(e.target.value)}
          rows={6}
          style={{ ...textInput, resize: "vertical" }}
        />
      </div>
    ) : null}
    {communityPost !== null ? (
      <div style={{ marginTop: 12 }}>
        <label htmlFor="youtube-community-input" style={labelStyle}>
          Community post
        </label>
        <textarea
          id="youtube-community-input"
          data-testid="youtube-community-input"
          value={communityPost}
          onChange={(e) => onCommunityPost(e.target.value)}
          rows={3}
          style={{ ...textInput, resize: "vertical" }}
        />
      </div>
    ) : null}
  </>
);

async function fetchYoutubeInfo(signal?: AbortSignal): Promise<YoutubeInfo> {
  const res = await fetchJsonResponse<YoutubeInfo & { error?: string }>("/api/youtube", { signal });
  if (!res.ok) throw new Error(res.body?.error ?? `GET /api/youtube failed: ${res.status}`);
  return res.body;
}

function buildYoutubePackPayload(args: {
  titles: TitleEntry[];
  titleAngles: TitleAngle[] | null;
  description: string;
  hashtagsLine: string;
  tagsLine: string;
  chapters?: YoutubeChapterInfo[];
  hook60: string | null;
  linkedinPost: string | null;
  communityPost: string | null;
}) {
  const pack: Record<string, unknown> = {
    titles: args.titles.map((t) => t.text),
    description: args.description,
    hashtags: hashtagsFromLine(args.hashtagsLine),
    tags: tagsFromLine(args.tagsLine),
  };
  if (args.titleAngles !== null) pack.titleAngles = args.titleAngles;
  if (args.chapters) pack.chapters = args.chapters;
  if (args.hook60 !== null) pack.hook60 = args.hook60;
  if (args.linkedinPost !== null) pack.linkedinPost = args.linkedinPost;
  if (args.communityPost !== null) pack.communityPost = args.communityPost;
  return { pack };
}

async function saveYoutubePack(payload: { pack: Record<string, unknown> }): Promise<string | null> {
  const res = await fetchJsonResponse<{ ok?: boolean; error?: string }>("/api/youtube", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.ok && res.body?.ok === true ? null : (res.body?.error ?? `save failed: ${res.status}`);
}

async function runYoutubeLoad(
  signal: AbortSignal | undefined,
  setInfo: (info: YoutubeInfo) => void,
  applyPack: (pack: NonNullable<YoutubeInfo["pack"]>) => void,
  setLoadError: (err: string) => void,
): Promise<void> {
  try {
    const body = await fetchYoutubeInfo(signal);
    setInfo(body);
    if (body.pack) applyPack(body.pack);
  } catch (err) {
    if (!signal?.aborted) setLoadError(err instanceof Error ? err.message : String(err));
  }
}

async function runYoutubeSave(
  payload: { pack: Record<string, unknown> },
  setBusy: (b: boolean) => void,
  setSaveError: (err: string | null) => void,
  reload: () => Promise<void>,
): Promise<void> {
  setBusy(true);
  setSaveError(null);
  try {
    const err = await saveYoutubePack(payload);
    if (err) setSaveError(err);
    else await reload();
  } catch (err) {
    setSaveError(err instanceof Error ? err.message : String(err));
  } finally {
    setBusy(false);
  }
}

function useYoutubeDraftFields() {
  const [titles, setTitles] = useState<TitleEntry[]>([]);
  const nextTitleIdRef = useRef(1);
  const [titleAngles, setTitleAngles] = useState<TitleAngle[] | null>(null);
  const [description, setDescription] = useState("");
  const [hashtagsLine, setHashtagsLine] = useState("");
  const [tagsLine, setTagsLine] = useState("");
  const [hook60, setHook60] = useState<string | null>(null);
  const [linkedinPost, setLinkedinPost] = useState<string | null>(null);
  const [communityPost, setCommunityPost] = useState<string | null>(null);

  const applyPack = useCallback((pack: NonNullable<YoutubeInfo["pack"]>) => {
    setTitles(pack.titles.map((text) => ({ id: nextTitleIdRef.current++, text })));
    setTitleAngles(pack.titleAngles ?? null);
    setDescription(pack.description);
    setHashtagsLine(hashtagsToLine(pack.hashtags));
    setTagsLine(tagsToLine(pack.tags));
    setHook60(pack.hook60 ?? null);
    setLinkedinPost(pack.linkedinPost ?? null);
    setCommunityPost(pack.communityPost ?? null);
  }, []);

  return {
    titles, setTitles, nextTitleIdRef, titleAngles, setTitleAngles,
    description, setDescription, hashtagsLine, setHashtagsLine, tagsLine, setTagsLine,
    hook60, setHook60, linkedinPost, setLinkedinPost, communityPost, setCommunityPost,
    applyPack,
  };
}

function useYoutubePanelState() {
  const [info, setInfo] = useState<YoutubeInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const {
    titles, setTitles, nextTitleIdRef, titleAngles, setTitleAngles,
    description, setDescription, hashtagsLine, setHashtagsLine, tagsLine, setTagsLine,
    hook60, setHook60, linkedinPost, setLinkedinPost, communityPost, setCommunityPost,
    applyPack,
  } = useYoutubeDraftFields();

  const load = useCallback(
    (signal?: AbortSignal) => runYoutubeLoad(signal, setInfo, applyPack, setLoadError),
    [applyPack],
  );

  useEffect(() => runAbortableEffect(load), [load]);

  const onSave = (): Promise<void> =>
    runYoutubeSave(
      buildYoutubePackPayload({
        titles, titleAngles, description, hashtagsLine, tagsLine,
        chapters: info?.pack?.chapters, hook60, linkedinPost, communityPost,
      }),
      setBusy,
      setSaveError,
      load,
    );

  const addTitle = (): void => {
    const nextId = nextTitleIdRef.current++;
    setTitles((prev) => [...prev, { id: nextId, text: "" }]);
    setTitleAngles((prev) => (prev ? [...prev, "alt"] : prev));
  };
  const removeTitle = (index: number): void => {
    setTitles((prev) => prev.filter((_, j) => j !== index));
    setTitleAngles((prev) => (prev ? prev.filter((_, j) => j !== index) : prev));
  };
  const changeTitle = (id: number, value: string): void => {
    setTitles((prev) => prev.map((p) => (p.id === id ? { ...p, text: value } : p)));
  };

  return {
    info,
    loadError,
    titles,
    titleAngles,
    description,
    setDescription,
    hashtagsLine,
    setHashtagsLine,
    tagsLine,
    setTagsLine,
    hook60,
    setHook60,
    linkedinPost,
    setLinkedinPost,
    communityPost,
    setCommunityPost,
    busy,
    saveError,
    onSave,
    addTitle,
    removeTitle,
    changeTitle,
  };
}

const YoutubeFormBody: React.FC<{ state: ReturnType<typeof useYoutubePanelState> }> = ({ state }) => {
  const tagsUsed = tagsBudgetUsed(state.tagsLine);
  return (
    <>
      <YoutubeTitlesField
        titles={state.titles}
        titleAngles={state.titleAngles}
        onChangeTitle={state.changeTitle}
        onRemoveTitle={state.removeTitle}
        onAddTitle={state.addTitle}
      />
      <div style={{ marginTop: 12 }}>
        <label htmlFor="youtube-description-input" style={labelStyle}>
          Description
        </label>
        <textarea
          id="youtube-description-input"
          data-testid="youtube-description-input"
          value={state.description}
          onChange={(e) => state.setDescription(e.target.value)}
          rows={6}
          style={{ ...textInput, resize: "vertical" }}
        />
      </div>
      <div style={{ marginTop: 12 }}>
        <label htmlFor="youtube-hashtags-input" style={labelStyle}>
          Hashtags (space-separated, # added if missing)
        </label>
        <input
          id="youtube-hashtags-input"
          data-testid="youtube-hashtags-input"
          type="text"
          value={state.hashtagsLine}
          onChange={(e) => state.setHashtagsLine(e.target.value)}
          style={textInput}
        />
      </div>
      <div style={{ marginTop: 12 }}>
        <label htmlFor="youtube-tags-input" style={labelStyle}>
          Tags (comma-separated)
        </label>
        <input
          id="youtube-tags-input"
          data-testid="youtube-tags-input"
          type="text"
          value={state.tagsLine}
          onChange={(e) => state.setTagsLine(e.target.value)}
          style={textInput}
        />
        <div
          data-testid="youtube-tags-counter"
          style={{
            ...counterText,
            ...(tagsUsed > TAGS_CHAR_LIMIT ? { color: "#FFB84D" } : {}),
          }}
        >
          {tagsUsed} / {TAGS_CHAR_LIMIT}
          {tagsUsed > TAGS_CHAR_LIMIT ? " (tags past the budget are dropped on save)" : ""}
        </div>
      </div>
      {state.info?.pack?.chapters && state.info.pack.chapters.length > 0 ? (
        <YoutubeChaptersSection chapters={state.info.pack.chapters} />
      ) : null}
      <YoutubeExtrasSection
        hook60={state.hook60}
        linkedinPost={state.linkedinPost}
        communityPost={state.communityPost}
        onHook60={state.setHook60}
        onLinkedinPost={state.setLinkedinPost}
        onCommunityPost={state.setCommunityPost}
      />
      {state.saveError ? (
        <div data-testid="youtube-error" style={errorText}>
          {state.saveError}
        </div>
      ) : null}
    </>
  );
};

const YoutubePanelFooter: React.FC<{ busy: boolean; onSave: () => Promise<void> }> = ({
  busy,
  onSave,
}) => (
  <div className="ossclip-modal-footer-between" style={{ gap: 12 }}>
    <div style={footNote}>
      Saves for future renders and rewrites the .youtube.md file now. Delete
      youtube-pack-approved.json in the workdir to let the AI regenerate.
    </div>
    <button
      data-testid="youtube-save-btn"
      style={{ ...confirmBtn, ...(busy ? { opacity: 0.6, cursor: "default" } : {}) }}
      onClick={() => void onSave()}
      disabled={busy}
    >
      {busy ? "Saving…" : "Save"}
    </button>
  </div>
);

const YoutubePanelBody: React.FC<{ state: ReturnType<typeof useYoutubePanelState> }> = ({
  state,
}) => {
  if (state.loadError) {
    return (
      <div data-testid="youtube-load-error" style={errorText}>
        Couldn&apos;t load the YouTube pack: {state.loadError}
      </div>
    );
  }
  if (state.info === null) return <div style={subtitle}>Loading…</div>;
  if (!state.info.available) {
    return (
      <div data-testid="youtube-unavailable" style={{ ...subtitle, marginTop: 12 }}>
        {NO_PACK_MESSAGE}
      </div>
    );
  }
  return <YoutubeFormBody state={state} />;
};

export const YoutubePanel: React.FC<YoutubePanelProps> = ({ onClose }) => {
  const state = useYoutubePanelState();
  const canEdit = state.info !== null && state.info.available && !state.loadError;

  return (
    <ModalShell
      onClose={onClose}
      title="YouTube SEO metadata"
      testId="youtube-modal"
      width={620}
      footer={canEdit ? <YoutubePanelFooter busy={state.busy} onSave={state.onSave} /> : null}
    >
      <YoutubePanelBody state={state} />
    </ModalShell>
  );
};

// Modal chrome matches ThumbnailPanel's (itself RenderModal's) — the
// editor's one dialog vocabulary.





const subtitle: React.CSSProperties = {
  fontSize: 13,
  color: "#8B8B9E",
  marginTop: 6,
  lineHeight: 1.4,
};

const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: 12,
  fontWeight: 600,
  color: "#C9C9D4",
  marginBottom: 8,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};

const textInput: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  background: "#09090D",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  padding: "10px 14px",
  color: "#EDEDF2",
  fontSize: 13,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
};

const titleRow: React.CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "center",
  marginBottom: 8,
};

const angleTag: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: "#8B8B9E",
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
  whiteSpace: "nowrap",
  // The widest label ([Benefit]) sets the column so the inputs line up.
  minWidth: 62,
};

const smallBtn: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "#C9C9D4",
  background: "#1A1A21",
  border: "1px solid #2A2A33",
  borderRadius: 6,
  padding: "6px 10px",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const counterText: React.CSSProperties = {
  marginTop: 6,
  fontSize: 12,
  color: "#8B8B9E",
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
};

const chaptersBox: React.CSSProperties = {
  border: "1px solid #2C2C38",
  borderRadius: 6,
  background: "#09090D",
  padding: "10px 14px",
  color: "#C9C9D4",
  fontSize: 13,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
  lineHeight: 1.6,
};

const errorText: React.CSSProperties = {
  marginTop: 12,
  color: "#FF5C5C",
  fontSize: 13,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
  whiteSpace: "pre-wrap",
};


const footNote: React.CSSProperties = {
  fontSize: 12,
  color: "#8B8B9E",
  lineHeight: 1.4,
  marginTop: 6,
};

const confirmBtn: React.CSSProperties = {
  background: "var(--accent-success)",
  border: "none",
  borderRadius: 6,
  color: "var(--bg-app)",
  padding: "9px 20px",
  fontSize: 13,
  fontWeight: 700,
  cursor: "pointer",
  whiteSpace: "nowrap",
};
