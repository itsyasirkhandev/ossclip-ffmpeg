import React, { useEffect, useRef, useState } from "react";
import { ModalShell } from "./ModalShell";

export interface DeleteTargetModalProps<T extends string> {
  title: React.ReactNode;
  ariaLabel: string;
  testId: string;
  optionTestIdPrefix: string;
  radioName: string;
  cancelTestId: string;
  confirmTestId: string;
  confirmLabel?: string;
  targets: readonly T[];
  describeTarget: (target: T) => { label: string; detail: string };
  initialTarget: T;
  onConfirm: (target: T) => void;
  onCancel: () => void;
}

export function DeleteTargetModal<T extends string>({
  title,
  ariaLabel,
  testId,
  optionTestIdPrefix,
  radioName,
  cancelTestId,
  confirmTestId,
  confirmLabel = "Delete",
  targets,
  describeTarget,
  initialTarget,
  onConfirm,
  onCancel,
}: DeleteTargetModalProps<T>): React.ReactElement {
  const [target, setTarget] = useState<T>(initialTarget);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    confirmRef.current?.focus();
  }, []);

  return (
    <ModalShell
      onClose={onCancel}
      asForm
      onSubmit={(e) => {
        e.preventDefault();
        onConfirm(target);
      }}
      title={title}
      ariaLabel={ariaLabel}
      subtitle="Undoable with ⌘Z, like every other edit"
      testId={testId}
      close="chip"
      closeLabel="esc cancel"
      mono
      width={420}
      panelStyle={{ padding: "18px 22px 20px", maxHeight: "none" }}
      footer={
        <>
          <button
            type="button"
            data-testid={cancelTestId}
            className="ossclip-btn ossclip-btn-ghost"
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="submit"
            data-testid={confirmTestId}
            className="ossclip-btn ossclip-btn-danger"
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div style={{ marginTop: 16 }}>
        {targets.map((value) => {
          const { label, detail } = describeTarget(value);
          return (
            <label key={value} style={row} data-testid={`${optionTestIdPrefix}-${value}`}>
              <input
                type="radio"
                name={radioName}
                value={value}
                checked={target === value}
                onChange={() => setTarget(value)}
                style={radio}
              />
              <span>
                <span style={optionLabel}>{label}</span>
                <span style={optionDetail}>{detail}</span>
              </span>
            </label>
          );
        })}
      </div>
    </ModalShell>
  );
}

const row: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 10,
  padding: "8px 0",
  cursor: "pointer",
};

const radio: React.CSSProperties = {
  accentColor: "#8ab4f8",
  marginTop: 2,
  cursor: "pointer",
};

const optionLabel: React.CSSProperties = {
  display: "block",
  fontSize: 13,
  fontWeight: 600,
  color: "#EDEDF2",
};

const optionDetail: React.CSSProperties = {
  display: "block",
  fontSize: 12,
  color: "#9A9AA3",
  marginTop: 2,
};
