import { useEffect } from "react";

/** Focus/scroll ownership for the existing drawer and nested confirmation dialogs. */
export function useModalFocus() {
  useEffect(() => {
    let current: HTMLElement | null = null;
    const returnTargets = new Map<HTMLElement, HTMLElement>();
    let isolated: { node: HTMLElement; inert: boolean }[] = [];
    const previousOverflow = document.body.style.overflow;
    const focusable = (dialog: HTMLElement) => [...dialog.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), select:not(:disabled), [href], [tabindex="0"]',
    )].filter((element) => !element.closest("[inert]") && !element.hidden);

    function release() { for (const { node, inert } of isolated) node.inert = inert; isolated = []; }
    function sync() {
      const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')];
      const next = dialogs.at(-1) ?? null;
      if (next === current) return;
      const previous = current;
      release();
      current = next;
      document.body.style.overflow = next ? "hidden" : previousOverflow;
      if (next) {
        if (!returnTargets.has(next)) returnTargets.set(next, document.activeElement as HTMLElement);
        // Isolate siblings along the modal's ancestor chain without hiding the modal itself.
        let branch: HTMLElement = next;
        while (branch.parentElement) {
          for (const sibling of branch.parentElement.children) {
            if (sibling === branch || !(sibling instanceof HTMLElement) || sibling.matches("script, style, .toast, .choice-select-menu, .drawer-scrim")) continue;
            isolated.push({ node: sibling, inert: sibling.inert }); sibling.inert = true;
          }
          branch = branch.parentElement;
          if (branch === document.body) break;
        }
        next.tabIndex = -1;
        const returnTo = previous && !previous.isConnected ? returnTargets.get(previous) : null;
        if (returnTo?.isConnected && next.contains(returnTo)) returnTo.focus();
        else (next.querySelector<HTMLElement>("[autofocus]") ?? focusable(next)[0] ?? next).focus({ preventScroll: true });
      } else if (previous) {
        const returnTo = returnTargets.get(previous);
        if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
      }
      if (previous && !previous.isConnected) returnTargets.delete(previous);
    }

    function keydown(event: KeyboardEvent) {
      if (!current || event.isComposing || (event.target as HTMLElement).closest('[role="listbox"]')) return;
      if (event.key === "Escape") {
        const close = current.querySelector<HTMLButtonElement>(".dialog-close:not(:disabled), .panel-close:not(:disabled)");
        if (close) { event.preventDefault(); close.click(); }
      }
      if (event.key !== "Tab") return;
      const elements = focusable(current);
      if (!elements.length) { event.preventDefault(); current.focus(); return; }
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !current.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    }

    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("keydown", keydown);
    sync();
    return () => { observer.disconnect(); document.removeEventListener("keydown", keydown); release(); document.body.style.overflow = previousOverflow; };
  }, []);
}
