import React from "react";
import type { ResolvedRedaction, Theme } from "@ossclip/core/browser";
import {
  EMPTY_LUT_MENU,
  GRADE_PRESET_IDS,
  configGradeName,
  effectiveGrade,
  gradeForSource,
  gradeSliderState,
  gradeSourceValue,
  type LutMenu,
} from "./colorPanel";
import { overlayDefaultDurationSec } from "./overlayLane";
import { handPlacedStartRect } from "./overlayBox";
import { FontCombobox } from "./FontCombobox";
import {
  button,
  label,
  numberInput,
  row,
  section,
  textInput,
  type InspectorProps,
} from "./inspectorTypes";
import {
  blurActive,
  formatRunInfoView,
  mmss,
  unpackRunInfo,
} from "./inspectorHelpers";
import {
  GradeSlider,
  InspectorToggleRow,
  OverlayAddSection,
  SfxAddSection,
  ThemeField,
} from "./InspectorFields";
import { BackgroundFrameSection } from "./InspectorBackgroundFrame";

const ProjectColorGradeSection: React.FC<{
  edits: InspectorProps["edits"];
  lutMenu: NonNullable<InspectorProps["lutMenu"]>;
}> = ({ edits, lutMenu }) => (
  <>
      {(() => {
        // Color grade — doc-global like the Captions switch above (one look
        // for the whole video, `OverrideDocSchema.colorGrade`), so it lives
        // on the no-selection panel. The dropdown maps the key's three
        // states EXACTLY (colorPanel.ts owns the mapping): "Default" deletes
        // the key, "Off" stores `false`, a look stores an object.
        const docGrade = edits.doc.colorGrade;
        const eff = effectiveGrade(docGrade, lutMenu.configGrade);
        // A slider write is the whole effective grade with one field changed
        // — on an inherited default this PROMOTES it to an editor override,
        // which is the only layer produce lets outlive the next run.
        const slide = (field: string, v: number): void => {
          if (eff === null) return;
          edits.setColorGrade({ ...eff, [field]: v }, `colorGrade:${field}`);
        };

        const sliders = eff === null ? null : gradeSliderState(eff);
        return (
          <div style={section} data-testid="color-section">
            <span style={label}>Color</span>
            <select
              aria-label="Color grade"
              data-testid="grade-source"
              style={numberInput}
              value={gradeSourceValue(docGrade, lutMenu.configGrade)}
              onChange={(e) => edits.setColorGrade(gradeForSource(e.target.value, docGrade))}
            >
              <option value="off">Off</option>
              {lutMenu.configGrade !== null ? (
                <option value="default">Default ({configGradeName(lutMenu.configGrade)})</option>
              ) : null}
              {GRADE_PRESET_IDS.map((id) => (
                <option key={id} value={`preset:${id}`}>
                  {id}
                </option>
              ))}
              {lutMenu.items.map((l) => (
                <option key={l.file} value={`lut:${l.file}`}>
                  {l.title} (.cube)
                </option>
              ))}
            </select>
            {eff !== null && eff.lut !== undefined ? (
              // A .cube bakes into the mezzanine at render time — there is no
              // browser-side 3D LUT to preview with, and faking one would
              // show a grade no render produces (colorPanel.ts's
              // `liveGradeSpec` is where the preview declines).
              <div data-testid="grade-lut-note" style={{ fontSize: 12, color: "#9A9AA3" }}>
                LUT grades apply on the next render; the preview stays ungraded.
              </div>
            ) : null}
            {sliders !== null ? (
              <>
                <GradeSlider id="intensity" value={sliders.intensity} min={0} max={1} step={0.01} onCommit={(v) => slide("intensity", v)} />
                <GradeSlider id="exposure" value={sliders.exposure} min={-2} max={2} step={0.05} onCommit={(v) => slide("exposure", v)} />
                <GradeSlider id="temperature" value={sliders.temperature} min={-100} max={100} step={1} onCommit={(v) => slide("temperature", v)} />
                <GradeSlider id="saturation" value={sliders.saturation} min={0} max={2} step={0.01} onCommit={(v) => slide("saturation", v)} />
                <GradeSlider id="contrast" value={sliders.contrast} min={0} max={2} step={0.01} onCommit={(v) => slide("contrast", v)} />
              </>
            ) : null}
            {lutMenu.issues.length > 0 ? (
              // A ~/.ossclip/luts author's only surface — the sfx panel's
              // show-don't-swallow rule for pack issues, applied to LUTs.
              <div data-testid="grade-lut-issues" style={{ fontSize: 12, color: "#FFE14D" }}>
                {lutMenu.issues.map((i) => `${i.file}: ${i.message}`).join(" · ")}
              </div>
            ) : null}
          </div>
        );
      })()}
      <BackgroundFrameSection edits={edits} />
  </>
);

const ProjectRedactionsSection: React.FC<{
  edits: InspectorProps["edits"];
  redactions: NonNullable<InspectorProps["redactions"]>;
  resolvedRedactions: NonNullable<InspectorProps["resolvedRedactions"]>;
  redactionSelection: string | null;
  onSelectRedaction: InspectorProps["onSelectRedaction"];
  autoRedactionIds: InspectorProps["autoRedactionIds"];
  hiddenAutoRedactions: NonNullable<InspectorProps["hiddenAutoRedactions"]>;
  onAddBlur: InspectorProps["onAddBlur"];
  onSeekSec: InspectorProps["onSeekSec"];
}> = ({
  edits,
  redactions,
  resolvedRedactions,
  redactionSelection,
  onSelectRedaction,
  autoRedactionIds,
  hiddenAutoRedactions,
  onAddBlur,
  onSeekSec,
}) => (
      <div style={section} data-testid="redactions-section">
        <span style={label}>Blur & Redactions</span>
        {onAddBlur ? (
          <button
            data-testid="add-blur-button"
            style={{ ...button, color: "#EDEDF2", borderColor: "#2A2A33" }}
            onClick={() => {
              blurActive();
              onAddBlur();
            }}
          >
            + Add blur at playhead
          </button>
        ) : null}
        {redactions.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {redactions.map((r) => {
              const span = resolvedRedactions.find((x) => x.id === r.id);
              const isAuto = autoRedactionIds?.has(r.id) ?? false;
              const selected = redactionSelection === r.id;
              return (
                <button
                  key={r.id}
                  data-testid={`redaction-item-${r.id}`}
                  style={{
                    ...button,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    textAlign: "left",
                    borderColor: selected ? "#5b8cff" : "var(--border-default)",
                  }}
                  onClick={() => {
                    blurActive();
                    onSelectRedaction?.(r.id);
                    if (span && onSeekSec) onSeekSec(span.outStart);
                  }}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {r.label || r.id}
                  </span>
                  <span style={{ fontSize: 11, color: "#9A9AA3", marginLeft: 8, flexShrink: 0 }}>
                    {r.style} · {isAuto ? "auto" : "manual"}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div style={{ fontSize: 12, color: "#9A9AA3" }}>
            No blurs yet. Click above or + Blur in the toolbar to mask part of the video.
          </div>
        )}
        {hiddenAutoRedactions.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
            <span style={label}>Hidden auto-detected</span>
            {hiddenAutoRedactions.map((r) => (
              <div
                key={r.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 12,
                  color: "#9A9AA3",
                }}
              >
                <span>{r.label || r.id}</span>
                <button
                  data-testid={`restore-redaction-${r.id}`}
                  style={{ ...button, padding: "4px 8px", fontSize: 11 }}
                  onClick={() => {
                    blurActive();
                    edits.restoreRedaction(r.id);
                  }}
                >
                  Restore
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
);


const ProjectRunInfoSection: React.FC<{
  runInfo: InspectorProps["runInfo"];
  producer: NonNullable<NonNullable<InspectorProps["runInfo"]>["production"]>["producer"] | null;
  totals: NonNullable<NonNullable<InspectorProps["runInfo"]>["usage"]>["totals"] | null;
  clip: NonNullable<NonNullable<InspectorProps["runInfo"]>["production"]>["clip"] | null;
  mmss: (sec: number) => string;
}> = ({ runInfo, producer, totals, clip, mmss }) => {
  if (!producer && !totals) return null;
  const { producerSuffix, totalsLine, costLine, clipLine } = formatRunInfoView(
    runInfo,
    producer,
    totals,
    clip,
    mmss,
  );
  return (
    <div style={section} data-testid="run-info">
      <span style={label}>This video</span>
      {producer ? (
        <div style={{ fontSize: 12, color: "#C9C9D4" }}>
          planned by <span style={{ color: "#EDEDF2" }}>{producer.provider}</span>
          {producerSuffix}
        </div>
      ) : null}
      {totalsLine ? <div style={{ fontSize: 12, color: "#C9C9D4" }}>{totalsLine}</div> : null}
      {costLine ? <div style={{ fontSize: 12, color: "#C9C9D4" }}>{costLine}</div> : null}
      {clipLine ? <div style={{ fontSize: 12, color: "#C9C9D4" }}>{clipLine}</div> : null}
    </div>
  );
};


const ProjectCaptionsSwitchNote: React.FC<{
  captionsHiddenByFlag: InspectorProps["captionsHiddenByFlag"];
  captionsHidden: boolean | undefined;
}> = ({ captionsHiddenByFlag, captionsHidden }) => {
  if (captionsHiddenByFlag === true) {
    return (
      <div data-testid="captions-flag-note" style={{ fontSize: 12, color: "#FFE14D", marginTop: 4 }}>
        This project was produced with --no-captions, which Render replays, so captions cannot be
        enabled here; re-run produce without the flag.
      </div>
    );
  }
  if (captionsHidden === true) {
    return (
      <div style={{ fontSize: 12, color: "#9A9AA3", marginTop: 4 }}>
        Hidden everywhere. The CTA keyword styling rides the caption track, so it is hidden too.
        Per-scene caption position/scale edits are kept.
      </div>
    );
  }
  return null;
};

const ProjectThemeTokensSection: React.FC<{
  theme: InspectorProps["edits"]["doc"]["theme"];
  resolvedTheme: InspectorProps["resolvedTheme"];
  patch: (key: string, v: string | number) => void;
}> = ({ theme, resolvedTheme, patch }) => (
  <>
    <div style={section}>
      <span style={label}>Theme</span>
      <div style={{ fontSize: 12, color: "#9A9AA3" }}>Nothing selected (global tokens).</div>
    </div>
    <div style={section}>
      <ThemeField id="accent" value={theme.accent ?? resolvedTheme.accent} isColor onCommit={(v) => patch("accent", v)} />
      <ThemeField id="fg" value={theme.fg ?? resolvedTheme.fg} isColor onCommit={(v) => patch("fg", v)} />
      <FontCombobox
        label="fontDisplay"
        testId="theme-fontDisplay"
        value={theme.fontDisplay ?? resolvedTheme.fontDisplay}
        onCommit={(stack) => patch("fontDisplay", stack)}
      />
    </div>
  </>
);

const ProjectCaptionsAndThemeSection: React.FC<{
  edits: InspectorProps["edits"];
  resolvedTheme: InspectorProps["resolvedTheme"];
  captionsHiddenByFlag: InspectorProps["captionsHiddenByFlag"];
  captionsEnabled: boolean;
  theme: InspectorProps["edits"]["doc"]["theme"];
  patch: (key: string, v: string | number) => void;
}> = ({ edits, resolvedTheme, captionsHiddenByFlag, captionsEnabled, theme, patch }) => {
  const locked = captionsHiddenByFlag === true;
  return (
    <>
      <div style={section} data-testid="captions-section">
        <span style={label}>Captions</span>
        <InspectorToggleRow
          labelText="Enable captions"
          switchTestId="captions-enable-switch"
          inputTestId="captions-visible-toggle"
          checked={captionsEnabled}
          disabled={locked}
          onChange={(checked) => edits.setCaptionsHidden(!checked)}
        />
        <ProjectCaptionsSwitchNote
          captionsHiddenByFlag={captionsHiddenByFlag}
          captionsHidden={edits.doc.captionsHidden}
        />
      </div>
      {captionsEnabled ? (
        <ProjectThemeTokensSection theme={theme} resolvedTheme={resolvedTheme} patch={patch} />
      ) : null}
    </>
  );
};


export const ProjectInspectorView: React.FC<{ props: InspectorProps }> = ({ props }) => {
  const {
    edits,
    resolvedTheme,
    runInfo,
    captionsHiddenByFlag,
    sfxEnabled = false,
    sfxLibrary = [],
    lutMenu = EMPTY_LUT_MENU,
    deletedScenes = [],
    sfxWordAtPlayhead = (): number | null => null,
    playheadSec,
    redactions = [],
    resolvedRedactions = [],
    redactionSelection = null,
    onSelectRedaction,
    autoRedactionIds,
    hiddenAutoRedactions = [],
    onAddBlur,
    onSeekSec,
  } = props;
  const theme = edits.doc.theme;
  const patch = (key: string, v: string | number) => edits.patchTheme({ [key]: v });
  const { totals, producer, clip } = unpackRunInfo(runInfo);
  const captionsEnabled = captionsHiddenByFlag !== true && edits.doc.captionsHidden !== true;
  return (
    <div>
      <ProjectCaptionsAndThemeSection
        edits={edits}
        resolvedTheme={resolvedTheme}
        captionsHiddenByFlag={captionsHiddenByFlag}
        captionsEnabled={captionsEnabled}
        theme={theme}
        patch={patch}
      />
      <ProjectColorGradeSection edits={edits} lutMenu={lutMenu} />
      <ProjectRedactionsSection
        edits={edits}
        redactions={redactions}
        resolvedRedactions={resolvedRedactions}
        redactionSelection={redactionSelection}
        onSelectRedaction={onSelectRedaction}
        autoRedactionIds={autoRedactionIds}
        hiddenAutoRedactions={hiddenAutoRedactions}
        onAddBlur={onAddBlur}
        onSeekSec={onSeekSec}
      />
      {sfxEnabled ? (
        // The palette lives on the no-selection panel beside the global
        // Captions switch, because "add a sound" is a decision about the whole
        // video rather than about the selected scene — and it is the one
        // surface `sfx.added` placements come from. Gated on the production
        // actually having a plan (the prop's own doc).
        <SfxAddSection edits={edits} library={sfxLibrary} wordAtPlayhead={sfxWordAtPlayhead} />
      ) : null}
      {props.onAddOverlayAtPlayhead ? <OverlayAddSection onAddAtPlayhead={props.onAddOverlayAtPlayhead} /> : null}
      <ProjectRunInfoSection runInfo={runInfo} producer={producer} totals={totals} clip={clip} mmss={mmss} />
      <div style={section}>
        {/* R21 §105 — the standard honesty line. It stays even on a no-LLM
            run: the cut and captions are machine-derived from ASR either way. */}
        <div data-testid="ai-disclaimer" style={{ fontSize: 12, color: "#9A9AA3" }}>
          AI can make mistakes. The cut, captions, and graphics are generated, so review them
          before publishing.
        </div>
      </div>
    </div>
  );
};

