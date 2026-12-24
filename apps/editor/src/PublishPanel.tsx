import React from "react";
import { ModalShell } from "./ModalShell";
import {
  NO_PACK_MESSAGE,
  NO_RENDER_MESSAGE,
  NOT_CONFIGURED_MESSAGE,
  overCapNote,
  panelCaptionCap,
  publishBusyLabel,
  SCHEDULE_PRESETS,
  type PanelYoutubePrivacy,
  type PublishInfo,
  type PublishReceiptInfo,
} from "./publishPanelUtils";
import { PublishYoutubePrivacyField, PublishRegenSection } from "./publishPanelParts";
import {
  usePublishPanelState,
  type NetworkGroup,
  type RegenResultEntry,
} from "./usePublishPanelState";
import {
  subtitle,
  chipStyle,
  chipOverCapStyle,
  chipOnStyle,
  labelStyle,
  textInput,
  accountBox,
  accountRow,
  providerTag,
  captionArea,
  counterText,
  errorText,
  footNote,
  confirmBtn,
} from "./publishPanelStyles";

export interface PublishPanelProps {
  onClose: () => void;
}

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

const PublishMixedNotice: React.FC<{ network: string; mixed: boolean }> = ({ network, mixed }) =>
  mixed ? (
    <div data-testid={`publish-mixed-${network}`} style={{ ...subtitle, marginBottom: 6 }}>
      These channels had different captions. Editing here sets one for every channel you pick in
      this group.
    </div>
  ) : null;

const PublishCaptionCounter: React.FC<{
  network: string;
  length: number;
  cap: number;
  pickedCount: number;
}> = ({ network, length, cap, pickedCount }) => {
  const overCapStyle = length > cap ? { color: "#FF5C5C" } : {};
  const suffix = pickedCount > 1 ? ` · posts to ${pickedCount} channels` : "";
  return (
    <div data-testid={`publish-count-${network}`} style={{ ...counterText, ...overCapStyle }}>
      {length} / {cap}
      {suffix}
    </div>
  );
};

const PublishNetworkBody: React.FC<
  PublishNetworkCommonProps & {
    group: NetworkGroup;
    ids: string[];
    pickedCount: number;
    text: string;
    cap: number;
  }
> = (props) => {
  const { group, ids, pickedCount, text, cap } = props;
  return (
    <>
      <PublishMixedNotice network={group.network} mixed={group.mixed} />
      <textarea
        data-testid={`publish-caption-${group.network}`}
        aria-label={`${group.network} caption`}
        value={text}
        rows={4}
        onChange={(e) => props.onCaptionChange(ids, e.target.value)}
        style={captionArea}
      />
      <PublishCaptionCounter
        network={group.network}
        length={text.length}
        cap={cap}
        pickedCount={pickedCount}
      />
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

const PublishNetworkCard: React.FC<
  PublishNetworkCommonProps & {
    group: NetworkGroup;
    durationSec: number | null | undefined;
    capById: Record<string, number | null>;
    selected: Record<string, boolean>;
    captions: Record<string, string>;
    onToggleChannel: (id: string, next: boolean) => void;
  }
> = (props) => {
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

const PublishScheduleSection: React.FC<{ s: ReturnType<typeof usePublishPanelState> }> = ({
  s,
}) => (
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
            s.setCaptions((prev) => ({
              ...prev,
              ...Object.fromEntries(ids.map((id) => [id, value])),
            }))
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
          <div className="clipyk-modal-footer-between" style={{ gap: 12 }}>
            <div style={footNote}>
              Sends through your Postiz instance on your connected accounts. Nothing goes anywhere
              until you press the button.
            </div>
            <button
              data-testid="publish-send"
              style={confirmBtn}
              disabled={s.busy}
              onClick={() => {
                if (s.pickedIds.length === 0) {
                  s.setSendError("Select at least one account to publish to.");
                  return;
                }
                if (s.scheduleInvalid) {
                  s.setSendError(
                    "Enter a valid schedule date and time, or clear it to publish now.",
                  );
                  return;
                }
                void s.onPublish();
              }}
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
