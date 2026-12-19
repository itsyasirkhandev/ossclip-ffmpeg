import React, { useId, useRef } from "react";
import { useNativeDialog } from "./useNativeDialog";

export interface ModalShellProps {
  onClose: () => void;
  title: React.ReactNode;
  ariaLabel?: string;
  subtitle?: React.ReactNode;
  testId?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
  width?: number;
  asForm?: boolean;
  onSubmit?: (e: React.FormEvent<HTMLFormElement>) => void;
  close?: "icon" | "chip" | "none";
  closeLabel?: string;
  closeTestId?: string;
  dismissable?: boolean;
  mono?: boolean;
  layout?: "default" | "flex";
  panelStyle?: React.CSSProperties;
  instant?: boolean;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getFocusableElements(dialog: HTMLDialogElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.tabIndex >= 0,
  );
}

function resolveTabWrapTarget(
  shiftKey: boolean,
  active: Element | null,
  first: HTMLElement,
  last: HTMLElement,
): HTMLElement | null {
  if (shiftKey && active === first) return last;
  if (!shiftKey && active === last) return first;
  return null;
}

function handleDialogTab(e: React.KeyboardEvent, dialog: HTMLDialogElement | null): void {
  if (!dialog) return;
  const focusable = getFocusableElements(dialog);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) return;
  const next = resolveTabWrapTarget(e.shiftKey, document.activeElement, first, last);
  if (next) {
    e.preventDefault();
    next.focus();
  }
}

function handleDialogEscape(
  e: React.KeyboardEvent,
  dialog: HTMLDialogElement | null,
  dismissable: boolean,
  onClose: () => void,
): void {
  e.stopPropagation();
  if (typeof dialog?.showModal !== "function" && dismissable) {
    onClose();
  }
}

function handleDialogKeyDown(
  e: React.KeyboardEvent,
  dialog: HTMLDialogElement | null,
  dismissable: boolean,
  onClose: () => void,
): void {
  if (e.key === "Escape") {
    handleDialogEscape(e, dialog, dismissable, onClose);
  } else if (e.key === "Tab" && typeof dialog?.showModal !== "function") {
    handleDialogTab(e, dialog);
  }
}

function buildDialogStyle(
  width: number | undefined,
  mono: boolean,
  panelStyle: React.CSSProperties | undefined,
): React.CSSProperties {
  return {
    ...(width !== undefined ? { width } : undefined),
    ...(mono ? { fontFamily: "var(--font-mono)" } : undefined),
    ...panelStyle,
  };
}

function dialogPanelClass(layout: "default" | "flex" | undefined, instant?: boolean): string {
  const base =
    layout === "flex"
      ? "ossclip-modal-panel ossclip-modal-panel-flex"
      : "ossclip-modal-panel";
  return instant ? `${base} ossclip-modal-instant` : base;
}

const ModalHeaderClose: React.FC<{
  close: "icon" | "chip" | "none";
  closeLabel: string;
  closeTestId?: string;
  onClose: () => void;
}> = ({ close, closeLabel, closeTestId, onClose }) => {
  if (close === "none") return null;
  if (close === "chip") {
    return (
      <button
        type="button"
        className="ossclip-modal-chip"
        data-testid={closeTestId}
        onClick={onClose}
      >
        {closeLabel}
      </button>
    );
  }
  return (
    <button
      type="button"
      className="ossclip-modal-close"
      data-testid={closeTestId}
      onClick={onClose}
      aria-label="Close"
    >
      <span aria-hidden="true">✕</span>
    </button>
  );
};

const ModalInnerContent: React.FC<{
  titleId: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  footer?: React.ReactNode;
  close: "icon" | "chip" | "none";
  closeLabel: string;
  closeTestId?: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ titleId, title, subtitle, footer, close, closeLabel, closeTestId, onClose, children }) => (
  <>
    <div className="ossclip-modal-header">
      <h2 id={titleId} className="ossclip-modal-title">
        {title}
      </h2>
      <ModalHeaderClose
        close={close}
        closeLabel={closeLabel}
        closeTestId={closeTestId}
        onClose={onClose}
      />
    </div>
    {subtitle != null ? <div className="ossclip-modal-subtitle">{subtitle}</div> : null}
    {children}
    {footer ? <div className="ossclip-modal-footer">{footer}</div> : null}
  </>
);

const ModalBodyWrap: React.FC<{
  asForm: boolean;
  onSubmit?: (e: React.FormEvent<HTMLFormElement>) => void;
  children: React.ReactNode;
}> = ({ asForm, onSubmit, children }) =>
  asForm ? (
    <form onSubmit={onSubmit} className="ossclip-modal-form">
      {children}
    </form>
  ) : (
    <>{children}</>
  );

function resolveDialogAria(
  ariaLabel: string | undefined,
  titleId: string,
  dismissable: boolean,
): Record<string, string | undefined> {
  return {
    "aria-label": ariaLabel,
    "aria-labelledby": ariaLabel ? undefined : titleId,
    closedby: dismissable ? "any" : "none",
  };
}

export const ModalShell: React.FC<ModalShellProps> = (props) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const dismissable = props.dismissable !== false;
  useNativeDialog(dialogRef, props.onClose, dismissable);

  return (
    <dialog
      ref={dialogRef}
      className={dialogPanelClass(props.layout, props.instant)}
      data-testid={props.testId}
      {...resolveDialogAria(props.ariaLabel, titleId, dismissable)}
      style={buildDialogStyle(props.width, props.mono === true, props.panelStyle)}
      onKeyDown={(e) => handleDialogKeyDown(e, dialogRef.current, dismissable, props.onClose)}
    >
      <ModalBodyWrap asForm={props.asForm === true} onSubmit={props.onSubmit}>
        <ModalInnerContent
          titleId={titleId}
          title={props.title}
          subtitle={props.subtitle}
          footer={props.footer}
          close={props.close ?? "icon"}
          closeLabel={props.closeLabel ?? "Esc close"}
          closeTestId={props.closeTestId}
          onClose={props.onClose}
        >
          {props.children}
        </ModalInnerContent>
      </ModalBodyWrap>
    </dialog>
  );
};
