"use client";

// A panel for tall, self-headed content (the Coach chat): slides in from the
// right on laptops, a dark bottom sheet on phones. Unlike ResponsiveModal it
// draws no title bar; the content brings its own header and close button.
//
//   <SidePanel open onClose={close} label="Coach">…</SidePanel>
//
// Same dismiss rules as ResponsiveModal: Escape, the Android back gesture,
// a click on the dimmed page, and the page behind does not scroll.

import "./sidePanel.css";
import { useEffect } from "react";
import BottomSheet from "../BottomSheet";
import FocusTrap from "../FocusTrap";
import useIsNarrow from "../../hooks/useIsNarrow";
import { registerDismissable } from "@/utils/backNavigation";

export default function SidePanel({ open = true, onClose, label, children, width = 440, sheetHeight = "92%" }) {
  const isNarrow = useIsNarrow(768);

  useEffect(() => {
    if (!open || isNarrow) return undefined; // BottomSheet handles its own
    const onKey = (e) => e.key === "Escape" && onClose?.();
    window.addEventListener("keydown", onKey);
    const unregister = registerDismissable(() => onClose?.());
    const body = document.body;
    const prev = body.style.overflow;
    body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      if (typeof unregister === "function") unregister();
      body.style.overflow = prev;
    };
  }, [open, isNarrow, onClose]);

  if (!open) return null;

  if (isNarrow) {
    return (
      <BottomSheet onClose={onClose} label={label} height={sheetHeight} themed>
        {children}
      </BottomSheet>
    );
  }

  return (
    <div className="ec-side-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <FocusTrap>
        <aside className="ec-side" role="dialog" aria-modal="true" aria-label={label} style={{ "--ec-side-w": `${width}px` }}>
          {children}
        </aside>
      </FocusTrap>
    </div>
  );
}
