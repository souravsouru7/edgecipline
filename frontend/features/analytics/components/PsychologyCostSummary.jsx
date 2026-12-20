"use client";

// Psychology cost on every plan: the money total and the top 3 leaks (what
// Starter pays for). Shared by /analytics and /indian-market/analytics; the
// Pro breakdown and Elite drill-down sit below it in PsychologyBreakdownCard.

import { Money } from "@/features/shared/components/ui";

const LEAK_KIND_LABEL = {
  emotion: "Emotional state",
  ruleViolation: "Rule broken",
  mistake: "Mistake tag",
};

export default function PsychologyCostSummary({ psychologyCost, market = "Forex" }) {
  if (!psychologyCost || psychologyCost.insufficient) return null;
  const currency = market === "Indian_Market" ? "INR" : "USD";
  const total = Number(psychologyCost.totalPsychologyCost) || 0;
  const leaks = Array.isArray(psychologyCost.topLeaks) ? psychologyCost.topLeaks.slice(0, 3) : [];
  if (total === 0 && leaks.length === 0) return null;

  return (
    <section className="ec-psysum" aria-label="Psychology cost">
      {total < 0 && (
        <div className="ec-psysum__total">
          <span className="ec-psysum__label">What your habits cost you</span>
          <Money value={total} currency={currency} signed className="ec-psysum__big" />
        </div>
      )}
      {leaks.length > 0 && (
        <ul className="ec-psysum__leaks">
          {leaks.map((leak) => (
            <li key={`${leak.type}:${leak.name}`} className="ec-psysum__leak">
              <span className="ec-psysum__kind">{LEAK_KIND_LABEL[leak.type] || "Behaviour"}</span>
              <span className="ec-psysum__name">{leak.name}</span>
              <span className="ec-psysum__meta">
                <Money value={leak.cost} currency={currency} signed />
                {leak.count != null && <span>{leak.count} {leak.count === 1 ? "trade" : "trades"}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
