import { useLayoutEffect, useRef, type ReactNode } from "react";
import { XIcon } from "./Icons";

interface Props {
  label: string;
  children: ReactNode;
  onClose: () => void;
  onMove?: (by: number) => void;
}

/** Native modal isolation includes the browser's video controls and fixed elements. */
export function Dialog({ label, children, onClose, onMove }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const origin = document.activeElement;
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    dialog.showModal();
    const observer = new MutationObserver(() => {
      if (dialog.open && document.activeElement === document.body) close.current?.focus({ preventScroll: true });
    });
    observer.observe(dialog, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      dialog.close();
      document.documentElement.style.overflow = overflow;
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="overlay"
      aria-label={label}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (!onMove || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        if (event.target instanceof Element && event.target.closest("video, input, textarea, [contenteditable]")) return;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          onMove(event.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <button type="button" ref={close} className="overlay-close" onClick={onClose} aria-label={`Close ${label.toLowerCase()}`}>
        <XIcon />
      </button>
      {children}
    </dialog>
  );
}
