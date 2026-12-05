import React from "react";
import { DeleteTargetModal } from "./DeleteTargetModal";
import type { DeleteWordsPlan, DeleteWordsTarget } from "./deleteWords";

const COPY: Record<DeleteWordsTarget, { label: string; detail: (plan: DeleteWordsPlan) => string }> =
  {
    caption: {
      label: "Remove from captions only",
      detail: () => "restorable (the words stay in the transcript and audio)",
    },
    "caption-video": {
      label: "Remove captions + video",
      detail: (plan) => {
        const total = plan.windows.reduce((s, w) => s + (w.endSec - w.startSec), 0);
        const places = plan.windows.length > 1 ? ` in ${plan.windows.length} places` : "";
        return (
          `cuts ${total.toFixed(1)}s out of the video${places} on the next Render; ` +
          "captions disappear now"
        );
      },
    },
  };

export const DeleteWordsModal: React.FC<{
  plan: DeleteWordsPlan;
  onConfirm: (target: DeleteWordsTarget) => void;
  onCancel: () => void;
}> = ({ plan, onConfirm, onCancel }) => {
  const n = plan.words.length;
  const places = plan.windows.length > 1 ? ` in ${plan.windows.length} places` : "";
  const words = `word${n === 1 ? "" : "s"}`;
  return (
    <DeleteTargetModal
      title={`delete ${n} ${words}${places}?`}
      ariaLabel={`Delete ${n} ${words}${places}`}
      testId="delete-words-modal"
      optionTestIdPrefix="delete-words-option"
      radioName="delete-words-target"
      cancelTestId="delete-words-cancel"
      confirmTestId="delete-words-confirm"
      targets={plan.targets}
      describeTarget={(t) => ({ label: COPY[t].label, detail: COPY[t].detail(plan) })}
      initialTarget={plan.defaultTarget ?? plan.targets[0]!}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
};
