"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getNotifications } from "@/services/notificationApi";
import "./notificationBell.css";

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
  return (
    <Link href="/notifications" aria-label={label} className="ec-bell">
      <Bell size={18} aria-hidden="true" />
      {count > 0 && <span className="ec-bell__dot" aria-hidden="true" />}
    </Link>
  );
}
