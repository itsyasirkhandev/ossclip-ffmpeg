import React, { useId, useRef } from "react";
import { useNativeDialog } from "./useNativeDialog";

export interface ModalShellProps {
  onClose: () => void;
  title: React.ReactNode;
  /** Screen-reader name when `title` is not a plain string. */
  ariaLabel?: string;
  subtitle?: React.ReactNode;
  /** Stable for e2e (`data-testid` on the dialog). */
  testId?: string;
  /** Buttons / controls pinned under the body. */
  footer?: React.ReactNode;
  children: React.ReactNode;
  /** Width override; 560 is the shell default. */
  width?: number;
  /** Panel is a `<form>` — Enter submits (delete dialogs' contract). */
  asForm?: boolean;
  onSubmit?: (e: React.FormEvent<HTMLFormElement>) => void;
  /** Header affordance: ✕ icon (default), esc chip, or none (required picker). */
  close?: "icon" | "chip" | "none";
  closeLabel?: string;
  closeTestId?: string;
  /** Escape + backdrop dismiss. `false` = required picker (nothing to go back to). */
  dismissable?: boolean;
  /** Mono type for keybinds / delete / picker panels. */
  mono?: boolean;
  /** Flex column layout scoped to `dialog[open]` (never set `display` unconditionally on `<dialog>`). */
  layout?: "default" | "flex";
  panelStyle?: React.CSSProperties;
}

/**
 * One modal chrome for the editor, backed by native `<dialog>` + `showModal()`.
 * The browser provides the top layer, inert background, focus containment,
 * `::backdrop`, `Esc` dismissal, and focus return to the invoker.
 *
 * Light dismiss uses declarative `closedby="any"` with a pointerdown/pointerup
 * coordinate fallback when `closedBy` is not yet supported (e.g. Safari).
 */
export const ModalShell: React.FC<ModalShellProps> = ({
  onClose,
  title,
  ariaLabel,
  subtitle,
  testId,
  footer,
  children,
  width,
  asForm = false,
  onSubmit,
  close = "icon",
  closeLabel = "esc close",
  closeTestId,
  dismissable = true,
  mono = false,
  layout = "default",
  panelStyle,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  useNativeDialog(dialogRef, onClose, dismissable);

  const headerClose =
    close === "none" ? null : close === "chip" ? (
      <button
        type="button"
        tabIndex={-1}
        className="ossclip-modal-chip"
        data-testid={closeTestId}
        onClick={onClose}
      >
        {closeLabel}
      </button>
    ) : (
      <button type="button" className="ossclip-modal-close" data-testid={closeTestId} onClick={onClose} aria-label="Close">
        ✕
      </button>
    );

  const inner = (
    <>
      <div className="ossclip-modal-header">
        <h1 id={titleId} className="ossclip-modal-title">
          {title}
        </h1>
        {headerClose}
      </div>
      {subtitle != null ? <div className="ossclip-modal-subtitle">{subtitle}</div> : null}
      {children}
      {footer ? <div className="ossclip-modal-footer">{footer}</div> : null}
    </>
  );

  const dialogClassName =
    layout === "flex" ? "ossclip-modal-panel ossclip-modal-panel-flex" : "ossclip-modal-panel";

  return (
    <dialog
      ref={dialogRef}
      className={dialogClassName}
      data-testid={testId}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel ? undefined : titleId}
      {...({ closedby: dismissable ? "any" : "none" } as Record<string, string>)}
      style={{
        ...(width !== undefined ? { width } : undefined),
        ...(mono ? { fontFamily: "var(--font-mono)" } : undefined),
        ...panelStyle,
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          // Stop Escape from bubbling to window-level editor shortcuts (e.g.
          // Overlay clearing selection) while keeping native <dialog> cancel.
          e.stopPropagation();
          if (typeof dialogRef.current?.showModal !== "function" && dismissable) {
            onClose();
          }
        } else if (e.key === "Tab" && dialogRef.current) {
          const focusable = Array.from(
            dialogRef.current.querySelectorAll<HTMLElement>(
              'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          ).filter((el) => el.tabIndex >= 0);
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (first && last) {
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first.focus();
            }
          }
        }
      }}
    >
      {asForm ? (
        <form onSubmit={onSubmit} className="ossclip-modal-form">
          {inner}
        </form>
      ) : (
        inner
      )}
    </dialog>
  );
};
