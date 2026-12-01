"use client";

import { useEffect, useRef } from "react";
import Button from "@/features/shared/components/ui/Button";

// Sits under a paginated list. Loads the next page when it scrolls into view
// (or on tap, for users who scroll faster than the network), so a trader with
// a thousand trades gets them 50 at a time instead of a 1,000-row DOM.
export default function LoadMoreSentinel({ hasMore, loading, onLoadMore, label = "Load more trades", loaded, total }) {
  // `themed` is still accepted from older callers; the kit button follows the theme.
  const ref = useRef(null);

  useEffect(() => {
    if (!hasMore || loading || !ref.current || typeof IntersectionObserver === "undefined") return undefined;
    const node = ref.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) onLoadMore?.();
      },
      { rootMargin: "240px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, onLoadMore]);

  if (!hasMore && !loading) return null;

  return (
    <div ref={ref} style={{ display: "flex", justifyContent: "center", padding: "14px 0 6px" }}>
      <Button variant="secondary" onClick={onLoadMore} loading={loading}>
        {loading ? "Loading…" : total ? `${label} (${loaded}/${total})` : label}
      </Button>
    </div>
  );
}
