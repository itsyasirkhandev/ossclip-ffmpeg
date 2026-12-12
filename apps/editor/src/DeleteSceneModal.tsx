import React from "react";
import { DeleteTargetModal } from "./DeleteTargetModal";
import type { DeletePlan, DeleteTarget } from "./deleteScene";

const COPY: Record<DeleteTarget, { label: string; detail: (plan: DeletePlan) => string }> = {
  graphic: {
    label: "Just the graphic",
    detail: (plan) =>
      plan.isSplitHalf
        ? "This half only (the take underneath keeps playing)"
        : "The take underneath keeps playing",
  },
  take: {
    label: "The whole take",
    detail: (plan) => `Cuts ${(plan.endSec - plan.startSec).toFixed(1)}s out of the video`,
  },
};

export const DeleteSceneModal: React.FC<{
  plan: DeletePlan;
  onConfirm: (target: DeleteTarget) => void;
  onCancel: () => void;
}> = ({ plan, onConfirm, onCancel }) => (
  <DeleteTargetModal
    title={
      <>
        Delete {plan.rootId}
        {plan.isSplitHalf ? <span style={halfChip}>half</span> : null}?
      </>
    }
    ariaLabel={`Delete ${plan.rootId}`}
    testId="delete-scene-modal"
    optionTestIdPrefix="delete-option"
    radioName="delete-target"
    cancelTestId="delete-cancel"
    confirmTestId="delete-confirm"
    confirmLabel="Delete scene"
    targets={plan.targets}
    describeTarget={(t) => ({ label: COPY[t].label, detail: COPY[t].detail(plan) })}
    initialTarget={plan.targets[0]!}
    onConfirm={onConfirm}
    onCancel={onCancel}
  />
);

const halfChip: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: "#0B0B0E",
  background: "#c5a3ff",
  borderRadius: 4,
  padding: "2px 6px",
  marginLeft: 6,
  verticalAlign: "middle",
};
