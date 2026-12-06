"use client";

// Full psychology cost (Pro): every costly emotion, mistake and broken rule.
// Drill-down (Elite): the losing trades behind the costliest ones. Shared by
// /analytics and /indian-market/analytics. `currency` is the symbol ("$", "₹").

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { breakdownView } from "@/features/analytics/utils/psychologyBreakdown.mjs";

function money(value, currency) {
  const n = Number(value) || 0;
  const abs = Math.abs(n).toLocaleString(currency === "₹" ? "en-IN" : "en-US", { maximumFractionDigits: 2 });
  return `${n < 0 ? "−" : ""}${currency}${abs}`;
}

export default function PsychologyBreakdownCard({ psychologyCost, currency = "$", style }) {
  const view = breakdownView(psychologyCost);
  const [open, setOpen] = useState(null);
  if (view.kind === "hidden") return null;

  if (view.kind === "locked") {
    return (
      <div style={{ marginBottom: 10, ...style }}>
        <LockedFeature
          compact
          tierLabel={view.tierLabel}
          title="Every emotion and mistake"
          text="See what each emotion, mistake and broken rule cost you — not just the top 3."
        />
      </div>
    );
  }

  return (
    <div className="ec-psyb" style={style}>
      {view.groups.length > 0 && (
        <div className="ec-psyb__grid">
          {view.groups.map((g) => (
            <div key={g.key} className="ec-psyb__group">
              <div className="ec-psyb__title">{g.title}</div>
              <ul>
                {g.items.map((i) => (
                  <li key={i.name}>
                    <span className="ec-psyb__name">{i.name}</span>
                    {i.count != null && <span className="ec-psyb__count">{i.count}×</span>}
                    <span className="ec-psyb__cost">{money(i.netPnL, currency)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {view.drilldown && view.drilldown.length > 0 && (
        <div className="ec-psyb__drill">
          <div className="ec-psyb__title">Costliest habits, trade by trade</div>
          {view.drilldown.map((c) => {
            const isOpen = open === c.name;
            return (
              <div key={c.name} className="ec-psyb__cat">
                <button type="button" className="ec-psyb__cat-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : c.name)}>
                  <span className="ec-psyb__name">{c.name}</span>
                  <span className="ec-psyb__count">{c.trades.length} trades</span>
                  <span className="ec-psyb__cost">{money(c.netPnL, currency)}</span>
                  <ChevronDown size={16} aria-hidden="true" style={{ transform: isOpen ? "rotate(180deg)" : "none", transition: "transform .15s" }} />
                </button>
                {isOpen && (
                  <ul className="ec-psyb__trades">
                    {c.trades.map((t, i) => (
                      <li key={t.tradeId || i}>
                        <span>{t.date ? new Date(t.date).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "—"}</span>
                        <span>{t.symbol || "—"}</span>
                        <span className="ec-psyb__cost">{money(t.profit, currency)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}

      {view.drilldownLock && (
        <LockedFeature
          compact
          tierLabel={view.drilldownLock}
          title="Trade-by-trade drill-down"
          text="Open each costly habit and see the exact trades behind it."
        />
      )}
    </div>
  );
}
