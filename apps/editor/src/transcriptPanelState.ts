import { useRef, useState } from "react";
import type { PlayerRef } from "@remotion/player";
import type { CaptionLine } from "@clipyk/core/browser";
import type { AddGraphicWord } from "./addedGraphics";
import type { useEdits } from "./useEdits";
import type { DeleteWordsPlan } from "./deleteWords";

export interface TranscriptPanelProps {
  /** Pristine pre-edit lines — the truth the retype guard compares against. */
  baseLines: CaptionLine[];
  /** The live merged lines — what the preview shows, edits included. */
  liveLines: CaptionLine[];
  /** The POST-hide lines — the exact track `applyCaptionLineTiming` runs on. */
  timingLines: CaptionLine[];
  fps: number;
  playerRef: React.RefObject<PlayerRef | null>;
  edits: ReturnType<typeof useEdits>;
  onDeleteWords: (plan: DeleteWordsPlan) => void;
  /** Pane width in px — owned by App, dragged via the divider (R16 §65). */
  width: number;
  workdir: string | null;
  toPlayerSec?: (sec: number) => number;
  fromPlayerSec?: (sec: number) => number;
  onAddOverlayAt?: (playerSec: number) => void;
  /** Opens the graphic editor modal over the selected words. `done(true)` clears the selection. */
  onAddGraphic?: (words: AddGraphicWord[], done: (added: boolean) => void) => void;
}

export function useTranscriptDraftState() {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{
    index: number;
    draft: string;
    srcStart: number;
    base: string;
  } | null>(null);
  const [selRaw, setSelRaw] = useState<{ anchor: number; focus: number; wordsLen: number } | null>(
    null,
  );
  const [rangeEditingRaw, setRangeEditing] = useState<{
    draft: string;
    fromSrcStart: number;
    toSrcStart: number;
    was: string;
    rawWas: string;
    covered: boolean;
    selLo: number;
    selHi: number;
  } | null>(null);
  return {
    query,
    setQuery,
    editing,
    setEditing,
    selRaw,
    setSelRaw,
    rangeEditingRaw,
    setRangeEditing,
  };
}

export function useTranscriptTimingUiState(workdir: string | null) {
  const [timing, setTiming] = useState<{
    track: CaptionLine[];
    from: number;
    to: number;
    span: { start: number; end: number };
    newSpan: { start: number; end: number };
  } | null>(null);
  const [timingPlaying, setTimingPlaying] = useState(false);
  const [timingLoop, setTimingLoop] = useState(false);
  const [timingPlayhead, setTimingPlayhead] = useState<number | null>(null);
  const [audioState, setAudioState] = useState<{
    workdir: string | null;
    audio: { channel: Float32Array; sampleRate: number } | null;
    duration: number;
  }>({ workdir, audio: null, duration: 0 });
  const audio = audioState.workdir === workdir ? audioState.audio : null;
  const audioDuration = audioState.workdir === workdir ? audioState.duration : 0;
  const setAudioDuration = (d: number): void =>
    setAudioState((prev) => ({
      workdir,
      audio: prev.workdir === workdir ? prev.audio : null,
      duration: d,
    }));
  const timingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const timingAudioRef = useRef<HTMLAudioElement | null>(null);
  const [timingDrag, setTimingDrag] = useState<{
    edge: "lead" | "tail" | "band";
    startX: number;
    span: { start: number; end: number };
  } | null>(null);

  return {
    timing,
    setTiming,
    timingPlaying,
    setTimingPlaying,
    timingLoop,
    setTimingLoop,
    timingPlayhead,
    setTimingPlayhead,
    audioState,
    setAudioState,
    audio,
    audioDuration,
    setAudioDuration,
    timingCanvasRef,
    timingAudioRef,
    timingDrag,
    setTimingDrag,
  };
}

export function useTranscriptMenuRefs() {
  const [currentIndex, setCurrentIndex] = useState<number | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const [addGraphicOpen, setAddGraphicOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  return {
    currentIndex,
    setCurrentIndex,
    helpOpen,
    setHelpOpen,
    menuPos,
    setMenuPos,
    deleteOpen,
    setDeleteOpen,
    deleteAllOpen,
    setDeleteAllOpen,
    addGraphicOpen,
    setAddGraphicOpen,
    bodyRef,
    rootRef,
    menuRef,
  };
}
