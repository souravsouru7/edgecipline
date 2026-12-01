"use client";

import { useCallback, useEffect, useRef } from "react";

const DEFAULT_MESSAGE = "You have unsaved changes. Leave without saving?";

/**
 * Warns before a half-filled form is lost.
 * - Closing / reloading the tab: the browser's own prompt (SetupBuilder pattern).
 * - Tapping an in-app link (sidebar, tabs, header): a confirm first.
 * Returns `confirmLeave()` for the form's own Cancel / Back buttons.
 */
export function useUnsavedChangesGuard(dirty, message = DEFAULT_MESSAGE) {
  const dirtyRef = useRef(dirty);
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);

  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    // Capture phase so the confirm runs before Next's <Link> navigates.
    const onClick = (e) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (!window.confirm(message)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, message]);

  return useCallback(() => !dirtyRef.current || window.confirm(message), [message]);
}
