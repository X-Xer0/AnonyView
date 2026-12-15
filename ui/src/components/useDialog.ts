import { useEffect, useRef, type RefObject } from "react";

const stack: number[] = [];
let nextId = 1;

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Dialog behaviour shared by every overlay: only the topmost layer answers Escape,
 * Tab is trapped inside the container, focus moves in on open and is restored on close.
 */
export function useDialog(containerRef: RefObject<HTMLElement | null>, onClose: () => void, active = true): void {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!active) return;
    const id = nextId++;
    stack.push(id);
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const container = containerRef.current;
    const initial = container?.querySelector<HTMLElement>(FOCUSABLE) ?? null;
    (initial ?? container)?.focus();

    const onKey = (e: KeyboardEvent): void => {
      if (stack[stack.length - 1] !== id) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || container === null) return;
      const items = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const idx = stack.indexOf(id);
      if (idx >= 0) stack.splice(idx, 1);
      if (previouslyFocused !== null && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, [active, containerRef]);
}
