"use client";

import Link from "next/link";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

const pill = {
  display: "inline-flex", alignItems: "center", gap: 4,
  fontSize: 12, fontWeight: 700, padding: "4px 8px",
  borderRadius: 999, textDecoration: "none",
};

// Compact quota indicator. Paid plans see the real daily limit ("12/30
// today"), never "unlimited" — no plan is. Free users see what's left this
// week, with a path to plans once they're near the wall.
export default function CoachQuotaPill({ quota }) {
  if (!quota) return null;

  if (quota.premium) {
    const daily = quota.daily;
    return (
      <span style={{ ...pill, color: "var(--ec-text-2)", background: "var(--ec-surface-2)" }}>
        {daily ? `${daily.remaining}/${daily.limit} today` : quota.tierLabel || "Paid plan"}
      </span>
    );
  }

  const low = quota.remaining <= 1;
  return (
    <Link
      href={pricingHref("pro", "coach-quota")}
      style={{
        ...pill,
        color: low ? "var(--ec-loss)" : "var(--ec-text-2)",
        background: low ? "var(--ec-loss-soft)" : "var(--ec-surface-2)",
      }}
    >
      {quota.remaining}/{quota.limit} this week
    </Link>
  );
}
