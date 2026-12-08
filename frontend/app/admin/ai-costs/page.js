"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getAdminAiCosts } from "@/services/adminApi";
import {
  Badge, Button, Card, ErrorState, Field, Input, ProgressBar, SegmentedControl, Spinner, StatCard,
} from "@/features/shared/components/ui";
import {
  STATUS_TEXT, count, featureName, headline, heavyUsers, moneyByFeature, notes, perAction,
  periodRange, planHealth, rangeDays, rupees,
} from "./aiCostSummary.mjs";
import "./aiCosts.css";

/* Admin › AI costs, in plain words: rupees first, one big number, a budget
   check per plan, where the money goes and who uses the most. The technical
   tables (tokens, models, retries) sit under "Details for developers". */

const PERIODS = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "month", label: "This month" },
  { value: "custom", label: "Pick dates" },
];

const STATUS_TONE = { ok: "neutral", close: "warning", over: "warning", none: "neutral" };

function SpendPerDay({ daily, rate }) {
  const days = Array.isArray(daily) ? daily : [];
  const max = Math.max(0, ...days.map((d) => Number(d.costUsd) || 0));
  if (!days.length || max === 0) return <p className="aic__row-note">No AI spend on these days.</p>;
  return (
    <>
      <div className="aic__days" role="img" aria-label={`AI spend per day, highest ${rupees(max * rate)}`}>
        {days.map((d) => {
          const cost = Number(d.costUsd) || 0;
          return (
            <span
              key={d.day}
              className={cost ? "aic__day" : "aic__day aic__day--empty"}
              style={{ height: `${Math.max(2, (cost / max) * 100)}%` }}
              title={`${d.day}: ${rupees(cost * rate)} · ${count(d.requests)} AI calls`}
            />
          );
        })}
      </div>
      <div className="aic__days-axis">
        <span>{days[0].day}</span>
        <span>Highest day: {rupees(max * rate)}</span>
        <span>{days[days.length - 1].day}</span>
      </div>
    </>
  );
}

function DevTable({ title, rows, keyName, labelFor, rate }) {
  return (
    <div>
      <h3 className="aic__section-title">{title}</h3>
      <div className="aic__table-wrap">
        <table className="aic__table">
          <thead>
            <tr>
              <th>{keyName}</th>
              <th className="aic__num">Calls</th>
              <th className="aic__num">Cost</th>
              <th className="aic__num">Estimated</th>
              <th className="aic__num">Failed</th>
              <th className="aic__num">Retries / backups</th>
              <th className="aic__num">Tokens in / out / thinking / cached</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7}>No data.</td></tr>}
            {rows.map((r) => (
              <tr key={r[keyName]}>
                <td>{labelFor ? labelFor(r[keyName]) : r[keyName]}</td>
                <td className="aic__num">{count(r.requests)}</td>
                <td className="aic__num">{rupees(r.costInr)}</td>
                <td className="aic__num">{rupees((Number(r.estimatedUsd) || 0) * rate)}</td>
                <td className="aic__num">{count(r.failures)}</td>
                <td className="aic__num">{count(r.retries)} / {count(r.hedgedAborted)}</td>
                <td className="aic__num">{count(r.inputTokens)} / {count(r.outputTokens)} / {count(r.thinkingTokens)} / {count(r.cachedTokens)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function AiCostsPage() {
  const router = useRouter();
  const today = useMemo(() => new Date(), []);
  const [period, setPeriod] = useState("30d");
  const [custom, setCustom] = useState(() => periodRange("30d", today));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const range = period === "custom" ? custom : periodRange(period, today);
  const days = rangeDays(range.from, range.to);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await getAdminAiCosts({ from: range.from, to: range.to }));
    } catch (err) {
      setError(err?.message || "Could not load AI costs.");
    } finally {
      setLoading(false);
    }
  }, [range.from, range.to]);

  useEffect(() => { load(); }, [load]);

  const rate = Number(data?.usdToInr) || 90;
  const hero = data ? headline(data, days) : null;
  const actions = data ? perAction(data) : null;
  const plans = data ? planHealth(data.byTier, days) : [];
  const money = data ? moneyByFeature(data.byFeature, rate) : [];
  const users = data ? heavyUsers(data.topUsers, rate) : [];

  return (
    <div className="aic">
      <header className="aic__bar">
        <Button variant="ghost" iconOnly aria-label="Back to dashboard" icon={<ArrowLeft size={20} />} onClick={() => router.push("/admin/dashboard")} />
        <div>
          <h1 className="aic__title">AI costs</h1>
          <p className="aic__sub">What AI is costing you, in plain words</p>
        </div>
      </header>

      <main className="aic__main">
        <Card>
          <div className="aic__filters">
            <SegmentedControl label="Period" options={PERIODS} value={period} onChange={setPeriod} />
            {period === "custom" && (
              <div className="aic__dates">
                <Field label="From">
                  <Input type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
                </Field>
                <Field label="To">
                  <Input type="date" value={custom.to} min={custom.from} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
                </Field>
              </div>
            )}
          </div>
        </Card>

        {error && <ErrorState title="Could not load AI costs" body={error} onRetry={load} />}
        {loading && !data && <Spinner size="28px" />}

        {data && (
          <>
            <Card className="aic__hero" aria-live="polite">
              <span className="aic__hero-amount">{hero.amount}</span>
              <span className="aic__hero-line">{hero.line}</span>
              <span className="aic__hero-detail">{hero.detail}</span>
            </Card>

            <div className="aic__stats">
              <StatCard label="Today" value={rupees(data.today?.costInr)} hint={`${count(data.today?.requests)} AI calls`} />
              <StatCard label="This month" value={rupees(data.monthToDate?.costInr)} hint={`${count(data.monthToDate?.requests)} AI calls`} />
              <StatCard label="One coach question" value={actions.coach} hint={actions.coachCount ? `average of ${count(actions.coachCount)}` : "no questions yet"} />
              <StatCard label="One screenshot read" value={actions.screenshot} hint={actions.screenshotCount ? `average of ${count(actions.screenshotCount)}` : "no reads yet"} />
            </div>

            <Card>
              <h2 className="aic__section-title">Are we within budget?</h2>
              <p className="aic__section-help">AI cost for each paying user, worked out for a full month, against the most we want to spend (half of what we keep from the plan).</p>
              <ul className="aic__rows">
                {plans.map((p) => (
                  <li key={p.tier} className="aic__row">
                    <div className="aic__row-top">
                      <span className="aic__row-name">{p.label} · {count(p.payers)} paying</span>
                      <Badge tone={STATUS_TONE[p.status]}>{STATUS_TEXT[p.status]}</Badge>
                    </div>
                    {p.payers > 0 && p.budget && <ProgressBar value={p.perMonth} max={p.budget} label={`${p.label}: ${rupees(p.perMonth)} of ${rupees(p.budget)} a month`} />}
                    <span className="aic__row-note">{p.sentence}</span>
                  </li>
                ))}
              </ul>
            </Card>

            <Card>
              <h2 className="aic__section-title">Where the money goes</h2>
              <p className="aic__section-help">Each AI feature, biggest cost first.</p>
              {money.length === 0 ? <p className="aic__row-note">No AI used in this period.</p> : (
                <ul className="aic__rows">
                  {money.map((m) => (
                    <li key={m.key} className="aic__row">
                      <div className="aic__row-top">
                        <span className="aic__row-name">{m.name}</span>
                        <span className="aic__row-value">{rupees(m.inr)} · {m.share}%</span>
                      </div>
                      <ProgressBar value={m.share} max={100} label={`${m.name}: ${m.share}% of AI spend`} />
                      <span className="aic__row-note">
                        {count(m.calls)} AI {m.calls === 1 ? "call" : "calls"}
                        {m.unpriced ? ` · ${count(m.unpriced)} older ${m.unpriced === 1 ? "call has" : "calls have"} no saved price` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <h2 className="aic__section-title">Spend per day</h2>
              <p className="aic__section-help">A sudden tall bar is worth a look.</p>
              <SpendPerDay daily={data.daily} rate={rate} />
            </Card>

            <Card>
              <h2 className="aic__section-title">Who uses the most</h2>
              <p className="aic__section-help">Top users by AI cost. Someone far above everyone else may be misusing the app.</p>
              {users.length === 0 ? <p className="aic__row-note">No one used AI in this period.</p> : (
                <ul className="aic__rows">
                  {users.map((u) => (
                    <li key={u.id} className="aic__row">
                      <div className="aic__row-top">
                        <span className="aic__row-name">{u.who}</span>
                        <span className="aic__row-value">{rupees(u.inr)}</span>
                      </div>
                      <span className="aic__row-note">
                        {count(u.calls)} AI {u.calls === 1 ? "call" : "calls"}
                        {u.unusual && <> · <Badge tone="warning">Unusually high</Badge></>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <h2 className="aic__section-title">Good to know</h2>
              <ul className="aic__notes">
                {notes(data).map((n) => <li key={n}>{n}</li>)}
              </ul>
            </Card>

            <Card>
              <details className="aic__dev">
                <summary>Details for developers</summary>
                <div className="aic__dev-body">
                  <p className="aic__row-note">Price table {data.pricingVersion} · ₹{rate} to $1. {data.note}</p>
                  <DevTable title="By feature" rows={data.byFeature || []} keyName="feature" labelFor={featureName} rate={rate} />
                  <DevTable title="By model (the model Google says answered)" rows={data.byModel || []} keyName="model" rate={rate} />
                  <DevTable title="By month" rows={data.monthly || []} keyName="month" rate={rate} />
                </div>
              </details>
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
