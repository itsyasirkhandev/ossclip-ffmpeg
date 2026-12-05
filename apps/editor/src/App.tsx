import React from "react";
import { computeStageLayout } from "./stageLayout";
import { Timeline } from "./Timeline";
import { ProjectPicker } from "./ProjectPicker";
import { useAppController } from "./useAppController";
import { AppModals, AppTopBar } from "./AppTopBarAndModals";
import { AppBanners } from "./AppBanners";
import { AppMainRow } from "./AppWorkspace";
import { shell, stateScreen } from "./appStyles";

export const App: React.FC = () => {
  const s = useAppController();
  const { error, setError, loadProduction, live, showPicker, recentProjects, openProject, stageAvail, viewZoom } = s;

  if (error) {
    return (
      <div style={shell}>
        <div style={stateScreen}>
          <div style={{ color: "var(--accent-danger)", fontFamily: "var(--font-mono)" }}>
            Couldn&apos;t load the production: {error}
          </div>
          <button
            type="button"
            className="ossclip-btn"
            style={{ marginTop: 16, alignSelf: "flex-start" }}
            onClick={() => {
              setError(null);
              void loadProduction().catch((err) =>
                setError(err instanceof Error ? err.message : String(err)),
              );
            }}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!live) {
    return (
      <div style={shell}>
        {showPicker ? (
          <ProjectPicker
            recent={recentProjects}
            required
            onOpen={openProject}
            onClose={() => {}}
          />
        ) : (
          <div style={stateScreen} role="status" aria-live="polite">
            <span className="ossclip-spin" aria-hidden />
            <span style={{ color: "var(--text-muted)" }}>Loading production…</span>
          </div>
        )}
      </div>
    );
  }

  const aspect = live.settings.width / live.settings.height;
  const { playerW, needsScroll: stageNeedsScroll } = computeStageLayout(
    stageAvail,
    aspect,
    viewZoom,
  );
  const { edits, cleanupCutlist, sfxPlan, sfxSelection, redactionSelection, retranscribeRange, selection, selectScene, selectSfxAndSeek, selectRedaction, playerRef, mergedRedactions, clock, sfxWords, sfxMarkers, overlayPlan, overlayMarkers, overlayWords, overlaySelection, selectOverlayAndSeek, overlaySoundsLive, addOverlayAt, findOverlayMatches, logoChips, openLogoSuggestion } = s;

  return (
    <div className="ossclip-shell" style={shell}>
      <a href="#editor-main" className="ossclip-skip-link">
        Skip to editor
      </a>
      <AppTopBar s={s} live={live} />
      <AppModals s={s} live={live} />
      <AppBanners s={s} />
      <AppMainRow s={s} live={live} playerW={playerW} stageNeedsScroll={stageNeedsScroll} />
      <Timeline
        cues={live.sceneCues}
        cuts={edits.doc.cuts}
        // The CURRENT render-props' spans (PLAN 2026-08-04 Task 4c fix
        // wave, review finding 1) — Timeline needs these to place an
        // ALREADY-APPLIED cut's seam marker at its true position via
        // `sourceToOutputClamped`; a NOT-YET-APPLIED cut's struck band
        // doesn't consume them at all.
        spans={live.spans ?? []}
        // Produce's labeled removals (cut review step 2) — the seams also
        // place through `spans`, same lookup as an applied cut's.
        cleanup={cleanupCutlist}
        durationSec={live.outputDurationSec}
        fps={live.settings.fps}
        playerRef={playerRef}
        selection={selection}
        onSelect={selectScene}
        edits={edits}
        // The revived-range hook (Phase A): Timeline calls this AFTER the
        // keep/dismiss dispatch, and only when material came BACK — see
        // `onRevived`'s docstring for why a re-remove must not fire it.
        onRevived={retranscribeRange}
        videoSrc={live.videoFileName}
        // The struck band's DISPLAY half (step 4 follow-up): a fresh cut's
        // doc window is old-clock, this ruler is the live one — the Timeline
        // prop doc owns the argument; identity when no veto is live.
        toLive={clock.toLive}
        // The pin's own conversion (source-anchoring audit, 2026-08-26): a
        // drag commit stores SOURCE seconds, so the block stays where it was
        // dropped across the next re-cut. Same mapper ⌘B's `splits[].src`
        // resolves through — one clock, both anchors.
        pinSourceSec={clock.toSourceSec}
        // The sound lane (Phase 4): NULL when this production has no plan, so
        // the row is not drawn at all — an empty array would draw an empty
        // lane, which is a different (and real) state (the prop's doc).
        sfxMarkers={sfxPlan.sfx === null ? null : sfxMarkers}
        sfxWords={sfxWords}
        sfxSelected={sfxSelection}
        onSelectSfx={selectSfxAndSeek}
        overlayMarkers={overlayPlan.words === null ? null : overlayMarkers}
        overlayWords={overlayWords}
        overlaySelected={overlaySelection}
        onSelectOverlay={selectOverlayAndSeek}
        overlaySounds={overlaySoundsLive}
        onAddOverlayAt={overlayPlan.words === null ? undefined : addOverlayAt}
        onFindOverlayMatches={overlayPlan.words === null ? undefined : findOverlayMatches}
        suggestionChips={logoChips}
        onOpenSuggestion={openLogoSuggestion}
        redactions={mergedRedactions}
        resolvedRedactions={live.redactions ?? []}
        redactionSelected={redactionSelection}
        onSelectRedaction={selectRedaction}
        toSourceSec={(outSec) => {
          // Output→source through the spans (R20 §97) — the filmstrip frame
          // must be the source second actually playing there, not the raw
          // output second, or every thumbnail past the first cut is wrong.
          for (const sp of live.spans ?? []) {
            if (outSec >= sp.outIn && outSec < sp.outOut) return sp.srcIn + (outSec - sp.outIn);
          }
          return (live.spans ?? [])[0]?.srcIn ?? outSec;
        }}
      />
    </div>
  );
};


/**
 * The render log tail (R17 §84): the FULL captured stream in its own scroll
 * box, stuck to the bottom while new lines arrive — until the user scrolls
 * up to read, which un-sticks it (scrolling back down re-arms the stick).
 */
