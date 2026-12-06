"use client";

import "./you.css";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isNavActive } from "@/features/shared/navigation";

const TABS = [
  { href: "/progress", label: "Mind Score" },
  { href: "/streaks", label: "Streaks" },
  { href: "/reflection", label: "Reflections" },
  { href: "/missions", label: "Missions" },
];

/**
 * The You section's tabs: Mind Score · Streaks · Reflections · Missions.
 * Real links (each tab is its own page), styled like the kit's
 * SegmentedControl, with aria-current on the open one.
 */
export default function YouTabs() {
  const pathname = usePathname() || "";
  return (
    <nav aria-label="You" className="ec-you-tabs">
      <div className="ec-seg ec-seg--block">
        {TABS.map((t) => {
          const active = isNavActive(pathname, t.href);
          return (
            <Link key={t.href} href={t.href} className="ec-seg__item ec-you-tabs__item ec-focusable" aria-current={active ? "page" : undefined}>
              {t.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
