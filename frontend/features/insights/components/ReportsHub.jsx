"use client";

import Link from "next/link";
import {
  Award, CalendarDays, CalendarRange, ChevronRight, Dna, ListChecks, Lock, Mail, ScanSearch, Share2,
} from "lucide-react";
import { Badge } from "@/features/shared/components/ui";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { reportCards } from "@/features/insights/utils/reportsCatalog.mjs";

const ICONS = {
  weekly: CalendarDays, monthly: CalendarRange, reportCard: Award, coachLetter: Mail,
  execution: ListChecks, dna: Dna, leakScan: ScanSearch, mentor: Share2,
};

/**
 * Every report in one grid. A padlock + plan name appears only when the
 * trader's plan doesn't include it; the card still opens the report page,
 * which explains what's in it and offers the upgrade (LockedFeature).
 */
export default function ReportsHub({ market = "Forex" }) {
  const { entitlements } = useTrialStatus();
  const cards = reportCards(entitlements, market);
  return (
    <ul className="ec-hub" aria-label="Reports">
      {cards.map((c) => {
        const Icon = ICONS[c.key];
        return (
          <li key={c.key}>
            <Link href={c.href} className="ec-hub__card ec-focusable">
              <span className="ec-hub__icon" aria-hidden="true"><Icon size={20} /></span>
              <span className="ec-hub__text">
                <span className="ec-hub__title">
                  {c.title}
                  {c.badge && <Badge tone="accent">{c.badge}</Badge>}
                  {c.locked && (
                    <Badge icon={<Lock size={12} aria-hidden="true" />}>{c.tierLabel || "Paid"}</Badge>
                  )}
                </span>
                <span className="ec-hub__line">{c.line}</span>
              </span>
              <ChevronRight size={18} className="ec-hub__chev" aria-hidden="true" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
