"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getNotifications } from "@/services/notificationApi";

// Shared key so the notifications screen can refresh the badge after marking
// things read.
export const UNREAD_COUNT_KEY = ["notifications", "unread-count"];

async function fetchUnreadCount() {
  const data = await getNotifications({ unreadOnly: true, limit: 50 });
  return Array.isArray(data) ? data.length : 0;
}

/**
 * Bell in the phone header, next to the avatar. Opens the notifications
 * screen; each notification there links on to its own page.
 * A failed count just hides the badge — the bell still works.
 */
export default function NotificationBell() {
  const pathname = usePathname();
  const { data: count = 0, refetch } = useQuery({
    queryKey: UNREAD_COUNT_KEY,
    queryFn: fetchUnreadCount,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });

  // Fresh count after moving between screens (e.g. back from Notifications).
  useEffect(() => { refetch(); }, [pathname, refetch]);

  useEffect(() => {
    const onPull = () => { refetch(); };
    window.addEventListener("ec:pull-refresh", onPull);
    return () => window.removeEventListener("ec:pull-refresh", onPull);
  }, [refetch]);

  const label = count > 0 ? `Notifications, ${count} unread` : "Notifications";
  const shown = count > 9 ? "9+" : String(count);

  return (
    <Link href="/notifications" aria-label={label} className="ec-bell">
      <Bell size={20} aria-hidden="true" />
      {count > 0 && <span className="ec-bell__badge" aria-hidden="true">{shown}</span>}
      <style jsx>{`
        .ec-bell {
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 40px;
          height: 40px;
          flex-shrink: 0;
          border-radius: 50%;
          background: var(--ec-surface-2);
          border: 1px solid var(--ec-border-strong);
          color: var(--ec-text);
          text-decoration: none;
        }
        .ec-bell:focus-visible {
          outline: 2px solid var(--ec-accent);
          outline-offset: 2px;
        }
        .ec-bell__badge {
          position: absolute;
          top: -4px;
          right: -4px;
          min-width: 20px;
          height: 20px;
          padding: 0 4px;
          border-radius: 999px;
          background: var(--ec-accent);
          color: var(--ec-on-accent);
          border: 2px solid var(--ec-bg);
          font-size: 12px;
          font-weight: 700;
          line-height: 16px;
          text-align: center;
          box-sizing: border-box;
        }
      `}</style>
    </Link>
  );
}
