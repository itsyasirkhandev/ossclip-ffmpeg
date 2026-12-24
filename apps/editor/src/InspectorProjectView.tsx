import React from "react";
import {
  CAPTION_THEME_IDS,
  CaptionThemeIdSchema,
  RELIGHT_PRESET_IDS,
  RELIGHT_PRESETS,
  RelightPresetIdSchema,
  parseRelightConfig,
  resolveRelightConfig,
  type RelightConfig,
  type ResolvedRelightConfig,
} from "@clipyk/core/browser";
import { addedSkippedHeading, type AddedSkippedRow } from "./addedGraphics";
import {
  EMPTY_LUT_MENU,
  GRADE_PRESET_IDS,
  configGradeName,
  effectiveGrade,
  gradeForSource,
  gradeSliderState,
  gradeSourceValue,
} from "./colorPanel";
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
import { blurActive, formatRunInfoView, mmss, unpackRunInfo } from "./inspectorHelpers";
import {
  GradeSlider,
  InspectorToggleRow,
  OverlayAddSection,
  SfxAddSection,
  ThemeField,
} from "./InspectorFields";
import { BackgroundFrameSection } from "./InspectorBackgroundFrame";

const ProjectAddedSkippedSection: React.FC<{
  addedSkipped: readonly AddedSkippedRow[];
  edits: InspectorProps["edits"];
}> = ({ addedSkipped, edits }) => {
  if (addedSkipped.length === 0) return null;
  return (
    <div style={section} data-testid="added-skipped">
      <span style={{ ...label, color: "#FFE14D" }}>{addedSkippedHeading(addedSkipped.length)}</span>
      {addedSkipped.map((r) => (
        <div
          key={r.id}
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
        >
          <span style={{ fontSize: 12, color: "#C9C9D4" }}>
            {r.id} · {r.component} · {r.reason}
          </span>
          <button
            type="button"
            data-testid={`added-skipped-remove-${r.id}`}
            style={{ ...button, padding: "4px 8px" }}
            onClick={() => {
              blurActive();
              edits.removeAddedScene(r.id);
            }}
          >
            Remove
          </button>
        </div>
      ))}
    </div>
  );
};

function activeRelightConfig(
  raw: InspectorProps["edits"]["doc"]["relight"],
): ResolvedRelightConfig | null {
  const parsed = parseRelightConfig(raw);
  return parsed ? resolveRelightConfig(parsed) : null;
}

function relightForPreset(
  value: string,
  prevIntensity: number | undefined,
): RelightConfig | false | null {
  if (value === "off") return false;
  const parsed = RelightPresetIdSchema.safeParse(value);
  if (!parsed.success) return null;
  const meta = RELIGHT_PRESETS[parsed.data];
  return {
    preset: parsed.data,
    intensity: prevIntensity ?? meta.defaultIntensity,
    backgroundDim: meta.defaultBackgroundDim,
    rimStrength: meta.defaultRimStrength,
  };
}

const ProjectRelightSection: React.FC<{
  edits: InspectorProps["edits"];
}> = ({ edits }) => {
  const active = activeRelightConfig(edits.doc.relight);

  const handlePresetChange = (value: string): void => {
    const next = relightForPreset(value, active?.intensity);
    if (next !== null) edits.setRelight(next);
  };

  const slide = (field: "intensity" | "backgroundDim" | "rimStrength", v: number): void => {
    if (active === null) return;
    edits.setRelight({ ...active, [field]: v }, `relight:${field}`);
  };

  return (
    <div style={section} data-testid="relight-section">
      <span style={label}>Studio Lighting</span>
      <select
        aria-label="Studio lighting preset"
        data-testid="relight-preset"
        style={numberInput}
        value={active ? active.preset : "off"}
        onChange={(e) => handlePresetChange(e.target.value)}
      >
        <option value="off">Off</option>
        {RELIGHT_PRESET_IDS.map((id) => (
          <option key={id} value={id}>
            {RELIGHT_PRESETS[id].label}
          </option>
        ))}
      </select>
      {active ? (
        <>
          <div data-testid="relight-note" style={{ fontSize: 12, color: "#9A9AA3" }}>
            Local RVM studio relighting applies on render.
          </div>
          <GradeSlider
            id="relight-intensity"
            value={active.intensity}
            min={0}
            max={1}
            step={0.01}
            onCommit={(v) => slide("intensity", v)}
          />
          <GradeSlider
            id="relight-bg-dim"
            value={active.backgroundDim}
            min={0}
            max={1}
            step={0.01}
            onCommit={(v) => slide("backgroundDim", v)}
          />
          <GradeSlider
            id="relight-rim"
            value={active.rimStrength}
            min={0}
            max={1}
            step={0.01}
            onCommit={(v) => slide("rimStrength", v)}
          />
        </>
      ) : null}
    </div>
  );
};

const ProjectColorGradeSection: React.FC<{
  edits: InspectorProps["edits"];
  lutMenu: NonNullable<InspectorProps["lutMenu"]>;
}> = ({ edits, lutMenu }) => (
  <>
    {(() => {
      const docGrade = edits.doc.colorGrade;
      const eff = effectiveGrade(docGrade, lutMenu.configGrade);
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
            <div data-testid="grade-lut-note" style={{ fontSize: 12, color: "#9A9AA3" }}>
              LUT grades apply on the next render; the preview stays ungraded.
            </div>
          ) : null}
          {sliders !== null ? (
            <>
              <GradeSlider
                id="intensity"
                value={sliders.intensity}
                min={0}
                max={1}
                step={0.01}
                onCommit={(v) => slide("intensity", v)}
              />
              <GradeSlider
                id="exposure"
                value={sliders.exposure}
                min={-2}
                max={2}
                step={0.05}
                onCommit={(v) => slide("exposure", v)}
              />
              <GradeSlider
                id="temperature"
                value={sliders.temperature}
                min={-100}
                max={100}
                step={1}
                onCommit={(v) => slide("temperature", v)}
              />
              <GradeSlider
                id="saturation"
                value={sliders.saturation}
                min={0}
                max={2}
                step={0.01}
                onCommit={(v) => slide("saturation", v)}
              />
              <GradeSlider
                id="contrast"
                value={sliders.contrast}
                min={0}
                max={2}
                step={0.01}
                onCommit={(v) => slide("contrast", v)}
              />
            </>
          ) : null}
          {lutMenu.issues.length > 0 ? (
            <div data-testid="grade-lut-issues" style={{ fontSize: 12, color: "#FFE14D" }}>
              {lutMenu.issues.map((i) => `${i.file}: ${i.message}`).join(" · ")}
            </div>
          ) : null}
        </div>
      );
    })()}
    <ProjectRelightSection edits={edits} />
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
                textAlign: "start",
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
              <span style={{ fontSize: 11, color: "#9A9AA3", marginInlineStart: 8, flexShrink: 0 }}>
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
}> = ({ runInfo, producer, totals, clip, mmss: formatMmss }) => {
  if (!producer && !totals) return null;
  const { producerSuffix, totalsLine, costLine, clipLine } = formatRunInfoView(
    runInfo,
    producer,
    totals,
    clip,
    formatMmss,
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
      <div
        data-testid="captions-flag-note"
        style={{ fontSize: 12, color: "#FFE14D", marginTop: 4 }}
      >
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
      <ThemeField
        id="accent"
        value={theme.accent ?? resolvedTheme.accent}
        isColor
        onCommit={(v) => patch("accent", v)}
      />
      <ThemeField
        id="fg"
        value={theme.fg ?? resolvedTheme.fg}
        isColor
        onCommit={(v) => patch("fg", v)}
      />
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
  baseCaptionTheme: InspectorProps["baseCaptionTheme"];
  captionsEnabled: boolean;
  theme: InspectorProps["edits"]["doc"]["theme"];
  patch: (key: string, v: string | number) => void;
}> = ({
  edits,
  resolvedTheme,
  captionsHiddenByFlag,
  baseCaptionTheme,
  captionsEnabled,
  theme,
  patch,
}) => {
  const locked = captionsHiddenByFlag === true;
  const activeCaptionTheme = edits.doc.captionTheme ?? baseCaptionTheme ?? "default";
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
        <div style={row}>
          <label htmlFor="caption-theme-select" style={label}>
            Caption theme
          </label>
          <select
            id="caption-theme-select"
            aria-label="Caption theme"
            data-testid="caption-theme-select"
            style={textInput}
            value={activeCaptionTheme}
            onChange={(e) => {
              const parsed = CaptionThemeIdSchema.safeParse(e.target.value);
              if (!parsed.success) return;
              const base = baseCaptionTheme ?? "default";
              edits.setCaptionTheme(parsed.data === base ? undefined : parsed.data);
            }}
          >
            {CAPTION_THEME_IDS.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </div>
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
    baseCaptionTheme,
    sfxEnabled = false,
    sfxLibrary = [],
    lutMenu = EMPTY_LUT_MENU,
    addedSkipped = [],
    sfxWordAtPlayhead = (): number | null => null,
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
      <ProjectAddedSkippedSection addedSkipped={addedSkipped} edits={edits} />
      <ProjectCaptionsAndThemeSection
        edits={edits}
        resolvedTheme={resolvedTheme}
        captionsHiddenByFlag={captionsHiddenByFlag}
        baseCaptionTheme={baseCaptionTheme}
        captionsEnabled={captionsEnabled}
        theme={theme}
        patch={patch}
      />
      <div style={section} data-testid="graphics-section">
        <span style={label}>Graphics</span>
        <InspectorToggleRow
          labelText="Show graphics"
          switchTestId="graphics-enable-switch"
          inputTestId="graphics-visible-toggle"
          checked={edits.doc.graphicsHidden !== true}
          onChange={(checked) => edits.setGraphicsHidden(!checked)}
        />
        {edits.doc.graphicsHidden === true ? (
          <div data-testid="graphics-hidden-note" style={{ fontSize: 12, color: "#9A9AA3" }}>
            Hidden in the preview and the render: storyboard shots, cards, and image overlays. Your
            graphics and their edits are kept; toggle back on to bring them back.
          </div>
        ) : null}
      </div>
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
        <SfxAddSection edits={edits} library={sfxLibrary} wordAtPlayhead={sfxWordAtPlayhead} />
      ) : null}
      {props.onAddOverlayAtPlayhead ? (
        <OverlayAddSection onAddAtPlayhead={props.onAddOverlayAtPlayhead} />
      ) : null}
      <ProjectRunInfoSection
        runInfo={runInfo}
        producer={producer}
        totals={totals}
        clip={clip}
        mmss={mmss}
      />
      <div style={section}>
        <div data-testid="ai-disclaimer" style={{ fontSize: 12, color: "#9A9AA3" }}>
          AI can make mistakes. The cut, captions, and graphics are generated, so review them before
          publishing.
        </div>
      </div>
    </div>
  );
};
