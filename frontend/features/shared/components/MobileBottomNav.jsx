"use client";

import { memo } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";
import { useMarket } from "@/context/MarketContext";
import { isChromeless, isItemActive, primaryNav } from "@/features/shared/navigation";
import { useLogTrade } from "@/features/trade/components/LogTradeChooser";
import { selection } from "@/utils/haptics";

// Hide bottom nav on these paths — auth flows, legal pages, admin portal,
// and any /add-trade or /upload-trade screen (those have their own focused
// chrome and shouldn't compete with a tab bar).
const HIDDEN_PATH_PREFIXES = [
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-otp",
  "/accept-terms",
  "/admin",
  "/terms",
  "/privacy-policy",
  "/support",
  "/add-trade",
  "/upload-trade",
  "/indian-market/add-trade",
  "/indian-market/upload-trade",
];

// Tabs: Home · Journal · [+ Log] · Insights · You. Same in both markets; the
// destinations come from features/shared/navigation. "+" opens the shared
// log-trade chooser. Checklist, Setups, Coach and Settings live on You.
const TAB_KEYS = ["home", "journal", "LOG", "insights", "you"];

// Keep in sync with .mobile-bottom-nav height in app/design-system.css.
const NAV_HEIGHT = 68;

function MobileBottomNav() {
  const pathname = usePathname() || "";
  const { currentMarket } = useMarket();
  const { open: openLogTrade } = useLogTrade();

  // Also every full-screen route (onboarding, legal, public share…): the tab
  // bar showed on /onboarding and let a new user leave setup half-way.
  if (isChromeless(pathname) || HIDDEN_PATH_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return null;
  }
  if (pathname === "/") return null;

  const byKey = Object.fromEntries(primaryNav(currentMarket).map((n) => [n.key, n]));
  const TABS = TAB_KEYS.map((k) =>
    k === "LOG" ? { key: k, label: "Log", Icon: Plus, primary: true, onClick: openLogTrade } : byKey[k],
  );

  return (
    <>
      <nav className="mobile-bottom-nav" aria-label="Primary">
        {TABS.map((tab) => {
          const { key, href, label, Icon, primary, onClick } = tab;
          const active = href ? isItemActive(pathname, tab) : false;
          const Tag = href ? Link : "button";
          const handle = () => {
            // A light native tick on a real change of tab, like system tab bars.
            if (!active) void selection();
            onClick?.();
          };
          return (
            <Tag
              key={key}
              {...(href ? { href, onClick: handle } : { type: "button", onClick: handle })}
              className={`ec-tab${primary ? " ec-tab--primary" : ""}${active ? " is-active" : ""}`}
              aria-label={primary ? "Log a trade" : label}
              aria-current={active ? "page" : undefined}
            >
              <span className={primary ? "mobile-bottom-nav-primary ec-tab__fab" : "ec-tab__icon"} aria-hidden="true">
                <Icon size={primary ? 24 : 22} strokeWidth={primary || active ? 2.4 : 1.9} />
              </span>
              <span className="ec-tab__label">{label}</span>
            </Tag>
          );
        })}
      </nav>
      {/* Spacer so page content can't be hidden behind the fixed nav.
          Only rendered below 1024px via CSS below. */}
      <div className="mobile-bottom-nav-spacer" aria-hidden="true" />

      <style jsx global>{`
        .mobile-bottom-nav,
        .mobile-bottom-nav-spacer {
          display: none;
        }
        /* The sidebar takes over from 1024px (app/design-system.css). */
        @media (max-width: 1023px) {
          .mobile-bottom-nav {
            display: flex;
          }
          .mobile-bottom-nav-spacer {
            display: block;
            height: calc(${NAV_HEIGHT}px + env(safe-area-inset-bottom, 0px));
          }
        }
      `}</style>
    </>
  );
}

export default memo(MobileBottomNav);
