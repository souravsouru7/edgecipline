"use client";

// App-wide search: one panel, opened from the header 🔍, the sidebar entry,
// or Ctrl+K / ⌘K. Only for signed-in pages (never login, onboarding, admin
// or other chromeless screens). Closes itself when the page changes.

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { hasValidAuthToken } from "@/utils/auth";
import { isChromeless } from "@/features/shared/navigation";

// Loaded on first open, so pages don't pay for it up front.
const GlobalSearch = dynamic(() => import("./components/GlobalSearch"), { ssr: false });

const SearchContext = createContext({ openSearch: () => {}, closeSearch: () => {}, available: false });

export function useSearch() {
  return useContext(SearchContext);
}

export function SearchProvider({ children }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  const allowed = useCallback(() => !isChromeless(pathname || "/") && hasValidAuthToken(), [pathname]);

  const openSearch = useCallback(() => {
    if (!allowed()) return;
    setMounted(true);
    setOpen(true);
  }, [allowed]);
  const closeSearch = useCallback(() => setOpen(false), []);

  // A new page always starts with search closed (adjusted during render, the
  // React-recommended way to reset state when a value changes).
  const [shownPath, setShownPath] = useState(pathname);
  if (shownPath !== pathname) {
    setShownPath(pathname);
    if (open) setOpen(false);
  }

  useEffect(() => {
    const onKey = (e) => {
      if (e.isComposing || e.altKey || e.shiftKey) return;
      if (!(e.ctrlKey || e.metaKey) || String(e.key).toLowerCase() !== "k") return;
      if (!allowed()) return;
      e.preventDefault();
      setMounted(true);
      setOpen((wasOpen) => !wasOpen);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [allowed]);

  const value = useMemo(
    () => ({ openSearch, closeSearch, available: !isChromeless(pathname || "/") }),
    [openSearch, closeSearch, pathname]
  );

  return (
    <SearchContext.Provider value={value}>
      {children}
      {mounted && <GlobalSearch open={open} onClose={closeSearch} />}
    </SearchContext.Provider>
  );
}
