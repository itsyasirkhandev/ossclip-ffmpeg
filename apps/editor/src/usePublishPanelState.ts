import React, { useCallback, useEffect, useRef, useState } from "react";
import { fetchJsonResponse, runAbortableEffect } from "./editorApi";
import { groupByNetwork } from "./publishGroups";

export type NetworkGroup = ReturnType<typeof groupByNetwork>[number];
import {
  scheduleIso,
  type PanelYoutubePrivacy,
  type PublishInfo,
  type PublishProgressInfo,
  type PublishReceiptInfo,
} from "./publishPanelUtils";

export type RegenResultEntry = { usage?: string; notes?: string[]; error?: string };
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

function pollPublishProgress(setProgress: (p: PublishProgressInfo | null) => void): () => void {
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
  const pickedIds = Object.entries(selected)
    .filter(([, on]) => on)
    .map(([id]) => id);
  const capById: Record<string, number | null> = Object.fromEntries(
    integrations.map((i) => [i.id, i.durationCapSec ?? null]),
  );
  const groups = groupByNetwork(
    integrations.map((i) => ({ ...i, caption: captions[i.id] ?? i.caption })),
  );
  const youtubePicked = integrations.some(
    (i) => i.provider === "youtube" && selected[i.id] === true,
  );
  const schedule = scheduleIso(scheduleLocal);
  const scheduleInvalid = scheduleLocal.trim().length > 0 && schedule === null;
  const receipt = sent ?? info?.receipt ?? null;
  return {
    pickedIds,
    capById,
    groups,
    youtubePicked,
    schedule,
    scheduleInvalid,
    hasReceipt: receipt !== null,
    receipt,
  };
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
    info,
    setInfo,
    loadError,
    setLoadError,
    selected,
    setSelected,
    captions,
    setCaptions,
    scheduleLocal,
    setScheduleLocal,
    youtubePrivacy,
    setYoutubePrivacy,
    scheduleRef,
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
    busy,
    setBusy,
    progress,
    setProgress,
    sendError,
    setSendError,
    sent,
    setSent,
    genBusy,
    setGenBusy,
    genError,
    setGenError,
    genUsage,
    setGenUsage,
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
    regenInstruction,
    setRegenInstruction,
    regenBusy,
    setRegenBusy,
    regenResult,
    setRegenResult,
    notesOpen,
    setNotesOpen,
    batchInstruction,
    setBatchInstruction,
    batchProgress,
    setBatchProgress,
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
          args.setBatchProgress({
            network: group.network,
            index: i + 1,
            total: args.targets.length,
          });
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

export function usePublishPanelState() {
  const form = usePublishFormFields();
  const send = usePublishSendState();
  const regen = usePublishRegenState();
  const load = useCallback(
    (signal?: AbortSignal) =>
      loadPublishState(signal, form.setInfo, form.setCaptions, form.setLoadError),
    [form.setInfo, form.setCaptions, form.setLoadError],
  );
  useEffect(() => runAbortableEffect(load), [load]);
  const derived = derivePublishView(
    form.info,
    form.selected,
    form.captions,
    form.scheduleLocal,
    send.sent,
  );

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

  const onRegenerate = async (
    network: string,
    ids: string[],
    currentCaption: string,
  ): Promise<void> => {
    const instruction = (regen.regenInstruction[network] ?? "").trim();
    if (instruction.length === 0) return;
    regen.setRegenBusy(network);
    try {
      await runRegenerateOne(
        network,
        ids,
        currentCaption,
        instruction,
        form.setCaptions,
        regen.setRegenResult,
        regen.setNotesOpen,
      );
    } finally {
      regen.setRegenBusy(null);
    }
  };

  const onRegenerateAll = async (): Promise<void> => {
    const shared = regen.batchInstruction.trim();
    const targets = derived.groups.filter((g) =>
      g.channels.some((c) => form.selected[c.id] === true),
    );
    if (shared.length === 0 || targets.length === 0) return;
    await runRegenerateBatch({
      shared,
      targets,
      regenInstruction: regen.regenInstruction,
      captions: form.captions,
      setBatchProgress: regen.setBatchProgress,
      setRegenBusy: regen.setRegenBusy,
      setCaptions: form.setCaptions,
      setRegenResult: regen.setRegenResult,
      setNotesOpen: regen.setNotesOpen,
    });
  };

  const onGeneratePack = (): Promise<void> => executeGeneratePack(send, load);

  return {
    ...form,
    ...send,
    ...regen,
    ...derived,
    onPublish,
    onRegenerate,
    onRegenerateAll,
    onGeneratePack,
  };
}
