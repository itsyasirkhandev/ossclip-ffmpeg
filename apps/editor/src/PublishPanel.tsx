import React, { useCallback, useEffect, useRef, useState } from "react";
import { ModalShell } from "./ModalShell";
import { fetchJsonResponse, runAbortableEffect } from "./editorApi";
import { groupByNetwork } from "./publishGroups";

type NetworkGroup = ReturnType<typeof groupByNetwork>[number];
import {
  NO_PACK_MESSAGE,
  NO_RENDER_MESSAGE,
  NOT_CONFIGURED_MESSAGE,
  overCapNote,
  PANEL_YOUTUBE_PRIVACIES,
  panelCaptionCap,
  publishBusyLabel,
  regenNotesSummary,
  SCHEDULE_PRESETS,
  scheduleIso,
  youtubePrivacyNote,
  type PanelYoutubePrivacy,
  type PublishInfo,
  type PublishProgressInfo,
  type PublishReceiptInfo,
} from "./publishPanelUtils";

export interface PublishPanelProps {
  onClose: () => void;
}

type RegenResultEntry = { usage?: string; notes?: string[]; error?: string };
type BatchProgress = { network: string; index: number; total: number };

async function fetchPublishInfo(signal?: AbortSignal): Promise<PublishInfo> {
  const res = await fetchJsonResponse<PublishInfo & { error?: string }>("/api/publish", { signal });
  if (!res.ok) throw new Error(res.body?.error ?? `GET /api/publish failed: ${res.status}`);
  return res.body;
}

async function postPublishRequest(payload: Record<string, unknown>): Promise<{
  receipt: PublishReceiptInfo | null;
  error: string | null;
}> {
  const res = await fetchJsonResponse<{
    ok?: boolean;
    receipt?: PublishReceiptInfo;
    error?: string;
  }>("/api/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok || res.body?.ok !== true || !res.body.receipt) {
    return { receipt: null, error: res.body?.error ?? `publish failed: ${res.status}` };
  }
  return { receipt: res.body.receipt, error: null };
}

async function postPublishRegenerate(
  network: string,
  instruction: string,
  currentCaption: string,
): Promise<{ caption?: string; entry: RegenResultEntry }> {
  const res = await fetchJsonResponse<{
    ok?: boolean;
    caption?: string;
    usage?: string;
    notes?: string[];
    error?: string;
  }>("/api/publish/regenerate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ network, instruction, currentCaption }),
  });
  if (!res.ok || res.body?.ok !== true || typeof res.body.caption !== "string") {
    return { entry: { error: res.body?.error ?? `regenerate failed: ${res.status}` } };
  }
  return {
    caption: res.body.caption,
    entry: { usage: res.body.usage, notes: res.body.notes ?? [] },
  };
}

async function postYoutubeGenerate(): Promise<{ usage: string | null; error: string | null }> {
  const res = await fetchJsonResponse<{ ok?: boolean; usage?: string; error?: string }>(
    "/api/youtube/generate",
    { method: "POST" },
  );
  if (!res.ok || res.body?.ok !== true) {
    return { usage: null, error: res.body?.error ?? `generate failed: ${res.status}` };
  }
  return { usage: res.body.usage ?? null, error: null };
}

function buildPublishPayload(args: {
  pickedIds: string[];
  schedule: string | null;
  captions: Record<string, string>;
  youtubePicked: boolean;
  youtubePrivacy: PanelYoutubePrivacy;
  hasReceipt: boolean;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    integrationIds: args.pickedIds,
    captions: Object.fromEntries(args.pickedIds.map((id) => [id, args.captions[id] ?? ""])),
  };
  if (args.schedule !== null) body.at = args.schedule;
  if (args.youtubePicked) body.youtubePrivacy = args.youtubePrivacy;
  if (args.hasReceipt) body.force = true;
  return body;
}

function pollPublishProgress(
  setProgress: (p: PublishProgressInfo | null) => void,
): () => void {
  let active = true;
  const tick = (): void => {
    void fetchJsonResponse<{ progress?: PublishProgressInfo | null }>("/api/publish/progress")
      .then((res) => {
        if (active && res.ok) setProgress(res.body?.progress ?? null);
      })
      .catch(() => {});
  };
  tick();
  const poll = window.setInterval(tick, 1000);
  return () => {
    active = false;
    window.clearInterval(poll);
  };
}

function derivePublishView(
  info: PublishInfo | null,
  selected: Record<string, boolean>,
  captions: Record<string, string>,
  scheduleLocal: string,
  sent: PublishReceiptInfo | null,
) {
  const integrations = info?.integrations ?? [];
  const pickedIds = Object.entries(selected).filter(([, on]) => on).map(([id]) => id);
  const capById: Record<string, number | null> = Object.fromEntries(
    integrations.map((i) => [i.id, i.durationCapSec ?? null]),
  );
  const groups = groupByNetwork(
    integrations.map((i) => ({ ...i, caption: captions[i.id] ?? i.caption })),
  );
  const youtubePicked = integrations.some((i) => i.provider === "youtube" && selected[i.id] === true);
  const schedule = scheduleIso(scheduleLocal);
  const scheduleInvalid = scheduleLocal.trim().length > 0 && schedule === null;
  const receipt = sent ?? info?.receipt ?? null;
  return { pickedIds, capById, groups, youtubePicked, schedule, scheduleInvalid, hasReceipt: receipt !== null, receipt };
}

function usePublishFormFields() {
  const [info, setInfo] = useState<PublishInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [captions, setCaptions] = useState<Record<string, string>>({});
  const [scheduleLocal, setScheduleLocal] = useState("");
  const [youtubePrivacy, setYoutubePrivacy] = useState<PanelYoutubePrivacy>("private");
  const scheduleRef = useRef<HTMLInputElement>(null);
  return {
    info, setInfo, loadError, setLoadError, selected, setSelected, captions, setCaptions,
    scheduleLocal, setScheduleLocal, youtubePrivacy, setYoutubePrivacy, scheduleRef,
  };
}

function usePublishSendState() {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<PublishProgressInfo | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState<PublishReceiptInfo | null>(null);
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [genUsage, setGenUsage] = useState<string | null>(null);
  useEffect(() => (busy ? pollPublishProgress(setProgress) : undefined), [busy]);
  return {
    busy, setBusy, progress, setProgress, sendError, setSendError, sent, setSent,
    genBusy, setGenBusy, genError, setGenError, genUsage, setGenUsage,
  };
}

function usePublishRegenState() {
  const [regenInstruction, setRegenInstruction] = useState<Record<string, string>>({});
  const [regenBusy, setRegenBusy] = useState<string | null>(null);
  const [regenResult, setRegenResult] = useState<Record<string, RegenResultEntry>>({});
  const [notesOpen, setNotesOpen] = useState<Record<string, boolean>>({});
  const [batchInstruction, setBatchInstruction] = useState("");
  const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(null);
  return {
    regenInstruction, setRegenInstruction, regenBusy, setRegenBusy, regenResult, setRegenResult,
    notesOpen, setNotesOpen, batchInstruction, setBatchInstruction, batchProgress, setBatchProgress,
  };
}

async function runRegenerateOne(
  network: string,
  ids: string[],
  currentCaption: string,
  instruction: string,
  setCaptions: React.Dispatch<React.SetStateAction<Record<string, string>>>,
  setRegenResult: React.Dispatch<React.SetStateAction<Record<string, RegenResultEntry>>>,
  setNotesOpen: React.Dispatch<React.SetStateAction<Record<string, boolean>>>,
): Promise<void> {
  setRegenResult((prev) => ({ ...prev, [network]: {} }));
  setNotesOpen((prev) => ({ ...prev, [network]: false }));
  try {
    const { caption, entry } = await postPublishRegenerate(network, instruction, currentCaption);
    if (caption !== undefined) {
      setCaptions((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, caption])) }));
    }
    setRegenResult((prev) => ({ ...prev, [network]: entry }));
  } catch (err) {
    setRegenResult((prev) => ({
      ...prev,
      [network]: { error: err instanceof Error ? err.message : String(err) },
    }));
  }
}

async function runRegenerateBatch(args: {
  shared: string;
  targets: NetworkGroup[];
  regenInstruction: Record<string, string>;
  captions: Record<string, string>;
  setBatchProgress: (p: BatchProgress | null) => void;
  setRegenBusy: (n: string | null) => void;
  setCaptions: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setRegenResult: React.Dispatch<React.SetStateAction<Record<string, RegenResultEntry>>>;
  setNotesOpen: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}): Promise<void> {
  try {
    await args.targets.reduce<Promise<void>>(
      (chain, group, i) =>
        chain.then(async () => {
          const ids = group.channels.map((c) => c.id);
          const perNetwork = (args.regenInstruction[group.network] ?? "").trim();
          args.setBatchProgress({ network: group.network, index: i + 1, total: args.targets.length });
          args.setRegenBusy(group.network);
          await runRegenerateOne(
            group.network,
            ids,
            args.captions[ids[0]!] ?? group.caption,
            perNetwork.length > 0 ? perNetwork : args.shared,
            args.setCaptions,
            args.setRegenResult,
            args.setNotesOpen,
          );
        }),
      Promise.resolve(),
    );
  } finally {
    args.setRegenBusy(null);
    args.setBatchProgress(null);
  }
}

async function loadPublishState(
  signal: AbortSignal | undefined,
  setInfo: (info: PublishInfo) => void,
  setCaptions: (captions: Record<string, string>) => void,
  setLoadError: (err: string) => void,
): Promise<void> {
  try {
    const body = await fetchPublishInfo(signal);
    setInfo(body);
    if (body.integrations) {
      setCaptions(Object.fromEntries(body.integrations.map((i) => [i.id, i.caption])));
    }
  } catch (err) {
    if (!signal?.aborted) setLoadError(err instanceof Error ? err.message : String(err));
  }
}

async function executePublish(
  payload: Record<string, unknown>,
  send: ReturnType<typeof usePublishSendState>,
): Promise<void> {
  send.setBusy(true);
  send.setSendError(null);
  try {
    const res = await postPublishRequest(payload);
    if (res.error) send.setSendError(res.error);
    else if (res.receipt) send.setSent(res.receipt);
  } catch (err) {
    send.setSendError(err instanceof Error ? err.message : String(err));
  } finally {
    send.setProgress(null);
    send.setBusy(false);
  }
}

async function executeGeneratePack(
  send: ReturnType<typeof usePublishSendState>,
  reload: () => Promise<void>,
): Promise<void> {
  send.setGenBusy(true);
  send.setGenError(null);
  try {
    const res = await postYoutubeGenerate();
    if (res.error) send.setGenError(res.error);
    else {
      send.setGenUsage(res.usage);
      await reload();
    }
  } catch (err) {
    send.setGenError(err instanceof Error ? err.message : String(err));
  } finally {
    send.setGenBusy(false);
  }
}

function usePublishPanelState() {
  const form = usePublishFormFields();
  const send = usePublishSendState();
  const regen = usePublishRegenState();
  const load = useCallback(
    (signal?: AbortSignal) => loadPublishState(signal, form.setInfo, form.setCaptions, form.setLoadError),
    [form.setInfo, form.setCaptions, form.setLoadError],
  );
  useEffect(() => runAbortableEffect(load), [load]);
  const derived = derivePublishView(form.info, form.selected, form.captions, form.scheduleLocal, send.sent);

  const onPublish = (): Promise<void> =>
    executePublish(
      buildPublishPayload({
        pickedIds: derived.pickedIds,
        schedule: derived.schedule,
        captions: form.captions,
        youtubePicked: derived.youtubePicked,
        youtubePrivacy: form.youtubePrivacy,
        hasReceipt: derived.hasReceipt,
      }),
      send,
    );

  const onRegenerate = async (network: string, ids: string[], currentCaption: string): Promise<void> => {
    const instruction = (regen.regenInstruction[network] ?? "").trim();
    if (instruction.length === 0) return;
    regen.setRegenBusy(network);
    try {
      await runRegenerateOne(network, ids, currentCaption, instruction, form.setCaptions, regen.setRegenResult, regen.setNotesOpen);
    } finally {
      regen.setRegenBusy(null);
    }
  };

  const onRegenerateAll = async (): Promise<void> => {
    const shared = regen.batchInstruction.trim();
    const targets = derived.groups.filter((g) => g.channels.some((c) => form.selected[c.id] === true));
    if (shared.length === 0 || targets.length === 0) return;
    await runRegenerateBatch({
      shared, targets, regenInstruction: regen.regenInstruction, captions: form.captions,
      setBatchProgress: regen.setBatchProgress, setRegenBusy: regen.setRegenBusy,
      setCaptions: form.setCaptions, setRegenResult: regen.setRegenResult, setNotesOpen: regen.setNotesOpen,
    });
  };

  const onGeneratePack = (): Promise<void> => executeGeneratePack(send, load);

  return { ...form, ...send, ...regen, ...derived, onPublish, onRegenerate, onRegenerateAll, onGeneratePack };
}

const PublishYoutubePrivacyField: React.FC<{
  youtubePrivacy: PanelYoutubePrivacy;
  onYoutubePrivacy: (p: PanelYoutubePrivacy) => void;
}> = ({ youtubePrivacy, onYoutubePrivacy }) => {
  const privacyNote = youtubePrivacyNote(youtubePrivacy);
  return (
    <div style={{ marginTop: 8 }}>
      <label style={{ ...counterText, marginRight: 8 }} htmlFor="publish-youtube-privacy">
        Privacy
      </label>
      <select
        id="publish-youtube-privacy"
        data-testid="publish-youtube-privacy"
        value={youtubePrivacy}
        onChange={(e) => onYoutubePrivacy(e.target.value as PanelYoutubePrivacy)}
        style={selectStyle}
      >
        {PANEL_YOUTUBE_PRIVACIES.map((p) => (
          <option key={p} value={p}>
            {p === "private" ? "Private (default)" : p === "unlisted" ? "Unlisted" : "Public"}
          </option>
        ))}
      </select>
      {privacyNote !== null ? (
        <div data-testid="publish-youtube-privacy-note" style={{ ...subtitle, color: "#E5B300" }}>
          {privacyNote}
        </div>
      ) : null}
    </div>
  );
};

const PublishRegenNotes: React.FC<{
  network: string;
  notes: string[];
  isNotesOpen: boolean;
  onToggleNotes: () => void;
}> = ({ network, notes, isNotesOpen, onToggleNotes }) => {
  if (notes.length === 0) return null;
  return (
    <>
      <button
        type="button"
        data-testid={`publish-regen-notes-toggle-${network}`}
        aria-expanded={isNotesOpen}
        onClick={onToggleNotes}
        style={notesToggle}
      >
        {regenNotesSummary(notes.length)} {isNotesOpen ? "▾" : "▸"}
      </button>
      {isNotesOpen
        ? notes.map((note) => (
            <div
              key={note}
              data-testid={`publish-regen-note-${network}`}
              style={{ ...subtitle, marginTop: 2, color: "#E5B300" }}
            >
              {note}
            </div>
          ))
        : null}
    </>
  );
};

const PublishRegenFeedback: React.FC<{
  network: string;
  result: RegenResultEntry | undefined;
  isNotesOpen: boolean;
  onToggleNotes: () => void;
}> = ({ network, result, isNotesOpen, onToggleNotes }) => (
  <>
    {result?.error !== undefined ? (
      <div data-testid={`publish-regen-error-${network}`} style={errorText}>
        {result.error}
      </div>
    ) : null}
    {result?.usage !== undefined ? (
      <div data-testid={`publish-regen-usage-${network}`} style={{ ...subtitle, marginTop: 4 }}>
        {result.usage}
      </div>
    ) : null}
    <PublishRegenNotes
      network={network}
      notes={result?.notes ?? []}
      isNotesOpen={isNotesOpen}
      onToggleNotes={onToggleNotes}
    />
  </>
);

const PublishRegenSection: React.FC<{
  network: string;
  regenId: string;
  regenInstruction: string;
  regenBusy: string | null;
  batchActive: boolean;
  result: RegenResultEntry | undefined;
  isNotesOpen: boolean;
  onInstructionChange: (v: string) => void;
  onRegenerate: () => void;
  onToggleNotes: () => void;
}> = ({
  network, regenId, regenInstruction, regenBusy, batchActive, result, isNotesOpen,
  onInstructionChange, onRegenerate, onToggleNotes,
}) => {
  const disabled = regenBusy !== null || batchActive || regenInstruction.trim().length === 0;
  return (
    <>
      <div style={{ marginTop: 6 }}>
        <label htmlFor={regenId} style={{ ...counterText, display: "block", marginBottom: 3 }}>
          Regenerate {network} caption
        </label>
        <div style={{ display: "flex", gap: 6 }}>
          <input
            id={regenId}
            data-testid={regenId}
            placeholder='Fix the caption, e.g. "the 50 teams figure was an example, not a fact"'
            value={regenInstruction}
            onChange={(e) => onInstructionChange(e.target.value)}
            style={{ ...textInput, flex: 1, padding: "6px 10px", fontSize: 12 }}
          />
          <button
            type="button"
            data-testid={`publish-regen-${network}`}
            disabled={disabled}
            onClick={onRegenerate}
            style={chipStyle}
          >
            {regenBusy === network ? "Regenerating…" : "Regenerate"}
          </button>
        </div>
      </div>
      <PublishRegenFeedback
        network={network}
        result={result}
        isNotesOpen={isNotesOpen}
        onToggleNotes={onToggleNotes}
      />
    </>
  );
};

const PublishChannelChip: React.FC<{
  channel: NetworkGroup["channels"][number];
  picked: boolean;
  note: string | null;
  onToggle: () => void;
}> = ({ channel, picked, note, onToggle }) => (
  <button
    type="button"
    data-testid={`publish-chip-${channel.id}`}
    aria-pressed={picked}
    disabled={note !== null}
    title={note ?? undefined}
    onClick={onToggle}
    style={{
      ...chipStyle,
      ...(picked ? chipOnStyle : {}),
      ...(note !== null ? chipOverCapStyle : {}),
    }}
  >
    {channel.name}
    {note !== null ? ` (${note})` : ""}
  </button>
);

interface PublishNetworkCommonProps {
  youtubePrivacy: PanelYoutubePrivacy;
  regenInstruction: string;
  regenBusy: string | null;
  batchActive: boolean;
  result: RegenResultEntry | undefined;
  isNotesOpen: boolean;
  onCaptionChange: (ids: string[], value: string) => void;
  onYoutubePrivacy: (p: PanelYoutubePrivacy) => void;
  onInstructionChange: (v: string) => void;
  onRegenerate: (ids: string[], text: string) => void;
  onToggleNotes: () => void;
}

const PublishNetworkBody: React.FC<PublishNetworkCommonProps & {
  group: NetworkGroup;
  ids: string[];
  pickedCount: number;
  text: string;
  cap: number;
}> = (props) => {
  const { group, ids, pickedCount, text, cap } = props;
  const overCapStyle = text.length > cap ? { color: "#FF5C5C" } : {};
  return (
    <>
      {group.mixed ? (
        <div data-testid={`publish-mixed-${group.network}`} style={{ ...subtitle, marginBottom: 6 }}>
          These channels had different captions. Editing here sets one for every channel you pick in
          this group.
        </div>
      ) : null}
      <textarea
        data-testid={`publish-caption-${group.network}`}
        aria-label={`${group.network} caption`}
        value={text}
        rows={4}
        onChange={(e) => props.onCaptionChange(ids, e.target.value)}
        style={captionArea}
      />
      <div data-testid={`publish-count-${group.network}`} style={{ ...counterText, ...overCapStyle }}>
        {text.length} / {cap}
        {pickedCount > 1 ? ` · posts to ${pickedCount} channels` : ""}
      </div>
      {group.network === "youtube" ? (
        <PublishYoutubePrivacyField
          youtubePrivacy={props.youtubePrivacy}
          onYoutubePrivacy={props.onYoutubePrivacy}
        />
      ) : null}
      <PublishRegenSection
        network={group.network}
        regenId={`publish-regen-instruction-${group.network}`}
        regenInstruction={props.regenInstruction}
        regenBusy={props.regenBusy}
        batchActive={props.batchActive}
        result={props.result}
        isNotesOpen={props.isNotesOpen}
        onInstructionChange={props.onInstructionChange}
        onRegenerate={() => props.onRegenerate(ids, text)}
        onToggleNotes={props.onToggleNotes}
      />
    </>
  );
};

const PublishNetworkCard: React.FC<PublishNetworkCommonProps & {
  group: NetworkGroup;
  durationSec: number | null | undefined;
  capById: Record<string, number | null>;
  selected: Record<string, boolean>;
  captions: Record<string, string>;
  onToggleChannel: (id: string, next: boolean) => void;
}> = (props) => {
  const { group, durationSec, capById, selected, captions, onToggleChannel } = props;
  const ids = group.channels.map((c) => c.id);
  const pickedInGroup = ids.filter((id) => selected[id] === true);
  const cap = panelCaptionCap(group.channels[0]!.provider);
  const text = captions[ids[0]!] ?? group.caption;

  return (
    <div style={accountBox}>
      <div style={accountRow}>
        <span style={providerTag}>{group.network}</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {group.channels.map((channel) => {
            const picked = selected[channel.id] === true;
            return (
              <PublishChannelChip
                key={channel.id}
                channel={channel}
                picked={picked}
                note={overCapNote(durationSec, capById[channel.id])}
                onToggle={() => onToggleChannel(channel.id, !picked)}
              />
            );
          })}
        </div>
      </div>
      {pickedInGroup.length > 0 ? (
        <PublishNetworkBody
          group={group}
          ids={ids}
          pickedCount={pickedInGroup.length}
          text={text}
          cap={cap}
          youtubePrivacy={props.youtubePrivacy}
          regenInstruction={props.regenInstruction}
          regenBusy={props.regenBusy}
          batchActive={props.batchActive}
          result={props.result}
          isNotesOpen={props.isNotesOpen}
          onCaptionChange={props.onCaptionChange}
          onYoutubePrivacy={props.onYoutubePrivacy}
          onInstructionChange={props.onInstructionChange}
          onRegenerate={props.onRegenerate}
          onToggleNotes={props.onToggleNotes}
        />
      ) : null}
    </div>
  );
};

const PublishBatchRegenBar: React.FC<{ s: ReturnType<typeof usePublishPanelState> }> = ({ s }) => {
  const disabled =
    s.regenBusy !== null ||
    s.batchProgress !== null ||
    s.batchInstruction.trim().length === 0 ||
    s.pickedIds.length === 0;
  return (
    <>
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <input
          id="publish-regen-all-instruction"
          aria-label="Instruction for regenerating selected captions"
          data-testid="publish-regen-all-instruction"
          placeholder='One instruction for every selected network, e.g. "shorter, no hashtags"'
          value={s.batchInstruction}
          onChange={(e) => s.setBatchInstruction(e.target.value)}
          style={{ ...textInput, flex: 1, padding: "6px 10px", fontSize: 12 }}
        />
        <button
          type="button"
          data-testid="publish-regen-all"
          disabled={disabled}
          onClick={() => void s.onRegenerateAll()}
          style={chipStyle}
        >
          Regenerate selected captions
        </button>
      </div>
      {s.batchProgress !== null ? (
        <div data-testid="publish-regen-all-progress" style={{ ...subtitle, marginBottom: 8 }}>
          Regenerating {s.batchProgress.network}… {s.batchProgress.index}/{s.batchProgress.total}
        </div>
      ) : null}
    </>
  );
};

const PublishScheduleSection: React.FC<{ s: ReturnType<typeof usePublishPanelState> }> = ({ s }) => (
  <div style={{ marginTop: 16 }}>
    <label htmlFor="publish-schedule" style={labelStyle}>
      When
    </label>
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <input
        id="publish-schedule"
        ref={s.scheduleRef}
        data-testid="publish-schedule"
        type="datetime-local"
        value={s.scheduleLocal}
        onChange={(e) => s.setScheduleLocal(e.target.value)}
        onClick={() => {
          try {
            s.scheduleRef.current?.showPicker?.();
          } catch {
            // Typing still works; nothing to report.
          }
        }}
        style={{ ...textInput, width: "auto", cursor: "pointer" }}
      />
      {SCHEDULE_PRESETS.map((preset) => (
        <button
          key={preset.label}
          type="button"
          data-testid={`publish-when-${preset.label.replace(/\s+/g, "-").toLowerCase()}`}
          onClick={() => s.setScheduleLocal(preset.at(new Date()))}
          style={chipStyle}
        >
          {preset.label}
        </button>
      ))}
      {s.scheduleLocal.trim().length > 0 ? (
        <button
          type="button"
          data-testid="publish-when-clear"
          onClick={() => s.setScheduleLocal("")}
          style={chipStyle}
        >
          Clear
        </button>
      ) : null}
      <span style={subtitle}>
        {s.schedule === null ? "empty = publish now" : `scheduled: ${s.schedule}`}
      </span>
    </div>
  </div>
);

const PublishFooterNotices: React.FC<{ s: ReturnType<typeof usePublishPanelState> }> = ({ s }) => (
  <>
    {s.sendError ? (
      <div data-testid="publish-error" style={errorText}>
        {s.sendError}
      </div>
    ) : null}
    {s.busy ? (
      <>
        <div data-testid="publish-busy-note" style={{ ...subtitle, marginTop: 12 }}>
          Encoding the delivery file and uploading through Postiz. This can take a few minutes for a
          long video.
        </div>
        <div data-testid="publish-progress" style={{ ...subtitle, marginTop: 4 }}>
          {publishBusyLabel(s.progress)}
        </div>
      </>
    ) : null}
  </>
);

const PublishFormBody: React.FC<{ s: ReturnType<typeof usePublishPanelState> }> = ({ s }) => (
  <>
    {s.genUsage !== null ? (
      <div data-testid="publish-generate-usage" style={{ ...subtitle, marginTop: 8 }}>
        {s.genUsage}
      </div>
    ) : null}
    {s.receipt !== null ? (
      <div data-testid="publish-receipt-note" style={{ ...subtitle, marginTop: 8 }}>
        This project already published on {s.receipt.publishedAt} to{" "}
        {s.receipt.targets.map((t) => t.provider).join(", ")}. Publishing again will post it again.
      </div>
    ) : null}
    <div style={{ marginTop: 16 }}>
      <label htmlFor="publish-regen-all-instruction" style={labelStyle}>
        Accounts
      </label>
      {(s.info?.integrations ?? []).length === 0 ? (
        <div style={subtitle}>No accounts connected in Postiz yet. Connect them there first.</div>
      ) : null}
      <PublishBatchRegenBar s={s} />
      {s.groups.map((group) => (
        <PublishNetworkCard
          key={group.network}
          group={group}
          durationSec={s.info?.durationSec}
          capById={s.capById}
          selected={s.selected}
          captions={s.captions}
          youtubePrivacy={s.youtubePrivacy}
          regenInstruction={s.regenInstruction[group.network] ?? ""}
          regenBusy={s.regenBusy}
          batchActive={s.batchProgress !== null}
          result={s.regenResult[group.network]}
          isNotesOpen={s.notesOpen[group.network] === true}
          onToggleChannel={(id, next) => s.setSelected((prev) => ({ ...prev, [id]: next }))}
          onCaptionChange={(ids, value) =>
            s.setCaptions((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, value])) }))
          }
          onYoutubePrivacy={s.setYoutubePrivacy}
          onInstructionChange={(v) =>
            s.setRegenInstruction((prev) => ({ ...prev, [group.network]: v }))
          }
          onRegenerate={(ids, text) => void s.onRegenerate(group.network, ids, text)}
          onToggleNotes={() =>
            s.setNotesOpen((prev) => ({ ...prev, [group.network]: prev[group.network] !== true }))
          }
        />
      ))}
    </div>
    <PublishScheduleSection s={s} />
    <PublishFooterNotices s={s} />
  </>
);

const PublishNoPackView: React.FC<{ s: ReturnType<typeof usePublishPanelState> }> = ({ s }) => (
  <div data-testid="publish-no-pack" style={{ ...subtitle, marginTop: 12 }}>
    {NO_PACK_MESSAGE}
    <div style={{ marginTop: 10 }}>
      <button
        type="button"
        data-testid="publish-generate-pack"
        disabled={s.genBusy}
        onClick={() => void s.onGeneratePack()}
        style={chipStyle}
      >
        {s.genBusy ? "Generating captions… (one LLM call)" : "Generate captions"}
      </button>
    </div>
    {s.genError !== null ? (
      <div data-testid="publish-generate-error" style={errorText}>
        {s.genError}
      </div>
    ) : null}
  </div>
);

const PublishDoneView: React.FC<{ sent: PublishReceiptInfo }> = ({ sent }) => (
  <div data-testid="publish-done" style={{ ...subtitle, marginTop: 12 }}>
    {sent.when.kind === "now"
      ? `Published to ${sent.targets.length} account(s).`
      : `Scheduled for ${sent.when.iso} on ${sent.targets.length} account(s).`}
    {sent.postIds.length > 0 ? ` Posts: ${sent.postIds.join(", ")}.` : ""} Track it in your Postiz
    launches view.
  </div>
);

function resolvePublishStaticNotice(info: PublishInfo): { testId: string; text: string } | null {
  if (!info.configured) return { testId: "publish-unconfigured", text: NOT_CONFIGURED_MESSAGE };
  if (info.reachable === false) {
    return { testId: "publish-unreachable", text: `Postiz didn't answer: ${info.reason}` };
  }
  if (!info.outPathExists) return { testId: "publish-no-render", text: NO_RENDER_MESSAGE };
  return null;
}

const PublishPanelStatus: React.FC<{ s: ReturnType<typeof usePublishPanelState> }> = ({ s }) => {
  if (s.loadError) {
    return (
      <div data-testid="publish-load-error" style={errorText}>
        Couldn't load publish state: {s.loadError}
      </div>
    );
  }
  if (s.info === null) return <div style={subtitle}>Loading…</div>;
  if (!s.info.packAvailable && s.info.configured && s.info.reachable !== false) {
    return <PublishNoPackView s={s} />;
  }
  const notice = resolvePublishStaticNotice(s.info);
  if (notice) {
    return (
      <div data-testid={notice.testId} style={{ ...subtitle, marginTop: 12 }}>
        {notice.text}
      </div>
    );
  }
  if (s.sent !== null) return <PublishDoneView sent={s.sent} />;
  return <PublishFormBody s={s} />;
};
export const PublishPanel: React.FC<PublishPanelProps> = ({ onClose }) => {
  const s = usePublishPanelState();
  const canPublish =
    s.info !== null &&
    s.info.configured &&
    s.info.reachable !== false &&
    s.info.packAvailable &&
    !s.loadError;

  const publishBtnLabel = s.busy
    ? publishBusyLabel(s.progress)
    : s.hasReceipt
      ? "Publish again"
      : s.schedule !== null
        ? "Schedule"
        : "Publish now";

  return (
    <ModalShell
      onClose={onClose}
      title="Publish to social"
      testId="publish-modal"
      width={640}
      panelStyle={{ maxWidth: "calc(100vw - 48px)", maxHeight: "calc(100dvh - 96px)", padding: 24 }}
      footer={
        canPublish ? (
          <div className="ossclip-modal-footer-between" style={{ gap: 12 }}>
            <div style={footNote}>
              Sends through your Postiz instance on your connected accounts. Nothing goes anywhere until
              you press the button.
            </div>
            <button
              data-testid="publish-send"
              style={confirmBtn}
              disabled={s.busy || s.pickedIds.length === 0 || s.scheduleInvalid}
              onClick={() => void s.onPublish()}
            >
              {publishBtnLabel}
            </button>
          </div>
        ) : null
      }
    >
      <PublishPanelStatus s={s} />
    </ModalShell>
  );
};

// ---- styles (the YoutubePanel palette) -------------------------------------

const backdrop: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.6)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  zIndex: 60,
};

const panel: React.CSSProperties = {
  width: 640,
  maxWidth: "calc(100vw - 48px)",
  maxHeight: "calc(100dvh - 96px)",
  overflowY: "auto",
  background: "#121218",
  border: "1px solid #2C2C38",
  borderRadius: 10,
  padding: 24,
  boxShadow: "0 24px 80px rgba(0,0,0,0.55)",
};

const header: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
};

const title: React.CSSProperties = {
  fontSize: 18,
  fontWeight: 700,
  color: "#EDEDF2",
  letterSpacing: "-0.01em",
};

const closeBtn: React.CSSProperties = {
  background: "transparent",
  border: "none",
  color: "#8B8B9E",
  fontSize: 16,
  cursor: "pointer",
  padding: "4px 8px",
  borderRadius: 4,
};

const subtitle: React.CSSProperties = {
  fontSize: 13,
  color: "#8B8B9E",
  marginTop: 6,
  lineHeight: 1.4,
};

const chipStyle: React.CSSProperties = {
  background: "transparent",
  border: "1px solid #3a3a44",
  borderRadius: 999,
  color: "#c9c9d4",
  cursor: "pointer",
  fontSize: 12,
  padding: "4px 10px",
};

const chipOverCapStyle: React.CSSProperties = {
  opacity: 0.45,
  cursor: "not-allowed",
};

const chipOnStyle: React.CSSProperties = {
  background: "#5b8cff",
  borderColor: "#5b8cff",
  color: "#0b0b0f",
  fontWeight: 700,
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
  boxSizing: "border-box",
  background: "#09090D",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  padding: "10px 14px",
  color: "#EDEDF2",
  fontSize: 13,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
};

// The modal palette's `textInput`, sized for a three-option dropdown sitting
// beside its label rather than a full-width field.
const selectStyle: React.CSSProperties = {
  ...textInput,
  width: "auto",
  padding: "5px 8px",
  fontSize: 12,
  cursor: "pointer",
};

const accountBox: React.CSSProperties = {
  border: "1px solid #2C2C38",
  borderRadius: 6,
  background: "#09090D",
  padding: "10px 14px",
  marginBottom: 8,
};

const accountRow: React.CSSProperties = {
  display: "flex",
  gap: 10,
  alignItems: "center",
  cursor: "pointer",
};

const providerTag: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: "#8B8B9E",
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  minWidth: 72,
};

const accountName: React.CSSProperties = {
  fontSize: 13,
  color: "#EDEDF2",
};

const captionArea: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  marginTop: 8,
  background: "#121218",
  border: "1px solid #2C2C38",
  borderRadius: 6,
  padding: "8px 12px",
  color: "#EDEDF2",
  fontSize: 13,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
  resize: "vertical",
};

const notesToggle: React.CSSProperties = {
  background: "transparent",
  border: "none",
  padding: 0,
  marginTop: 4,
  cursor: "pointer",
  textAlign: "left",
  fontSize: 12,
  color: "#E5B300",
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
};

const counterText: React.CSSProperties = {
  marginTop: 4,
  fontSize: 12,
  color: "#8B8B9E",
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
};

const errorText: React.CSSProperties = {
  marginTop: 12,
  color: "#FF5C5C",
  fontSize: 13,
  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
  whiteSpace: "pre-wrap",
};

const footerRow: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 12,
  marginTop: 20,
};

const footNote: React.CSSProperties = {
  fontSize: 12,
  color: "#8B8B9E",
  lineHeight: 1.4,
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
