"use client";

// Opens in-app search. Phone header: a 40px round icon button next to the
// bell (same look). Sidebar: a full-width row with the shortcut hint, icon
// only in the 72px rail.

import "./searchButton.css";
import { useSyncExternalStore } from "react";
import { Search } from "lucide-react";
import { Button } from "@/features/shared/components/ui";
import { useSearch } from "../SearchProvider";

const noop = () => () => {};
const isApple = () => /Mac|iPhone|iPad|iPod/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || "");

/** "⌘K" on Apple devices, "Ctrl K" elsewhere (and on the server render). */
export function useShortcutLabel() {
  return useSyncExternalStore(noop, () => (isApple() ? "⌘K" : "Ctrl K"), () => "Ctrl K");
}

export default function SearchButton({ variant = "header" }) {
  const { openSearch, available } = useSearch();
  const shortcut = useShortcutLabel();
  if (!available) return null;

  if (variant === "sidebar") {
    return (
      <Button
        variant="ghost"
        className="app-sidebar__search"
        onClick={openSearch}
        title={`Search (${shortcut})`}
        aria-label="Search"
        aria-keyshortcuts="Control+K Meta+K"
        icon={<Search size={18} aria-hidden="true" />}
      >
        <span className="app-sidebar__label">Search</span>
        <kbd className="app-sidebar__label app-sidebar__kbd">{shortcut}</kbd>
      </Button>
    );
  }

  return (
    <Button
      variant="ghost"
      iconOnly
      className="ec-hdr-search"
      onClick={openSearch}
      aria-label="Search"
      icon={<Search size={18} aria-hidden="true" />}
    />
  );
}
