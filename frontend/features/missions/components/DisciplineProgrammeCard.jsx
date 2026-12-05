"use client";

// 30-Day Discipline Programme card (build-plan job 27, Elite) — top of the
// Missions page. Four guided weeks built on missions, a badge at the end.

import "./disciplineProgramme.css";
import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, Check, Medal } from "lucide-react";
import { Button, Card, Placeholder, PlanBadge, ResponsiveModal } from "@/features/shared/components/ui";
import { getProgramme, leaveProgramme, startProgramme } from "@/features/missions/api/missionsApi";
import { MISSIONS_KEY } from "@/features/missions/hooks/useMissions";
import { currentWeek, HOW_IT_WORKS, INTRO_LINES, programmeView, WEEK_HINTS, weekAction, weekLine } from "@/features/missions/utils/programme.mjs";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { useMarket } from "@/context/MarketContext";
import { marketRoutes } from "@/features/shared/navigation";

const KEY = [...MISSIONS_KEY, "programme"];
const GOLD = "#B7791F";

const rowStyle = { display: "flex", alignItems: "center", gap: 12, padding: "10px 0", borderTop: "1px solid var(--ec-border)" };

/** "How it works": the whole programme in plain words. */
function HowItWorks({ open, onClose }) {
  return (
    <ResponsiveModal open={open} onClose={onClose} title="How the 30 days work" width={480}>
      <div className="ec-prog__guide">
        <p>Four weeks, one habit each. Your normal journaling counts by itself: you never tick anything.</p>
        <div>
          <h3>What counts each week</h3>
          <ol>
            {[1, 2, 3, 4].map((w) => <li key={w}><b>Week {w}.</b> {WEEK_HINTS[w]}</li>)}
          </ol>
        </div>
        <div>
          <h3>The rules</h3>
          <ul>
            {HOW_IT_WORKS.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
        <Button variant="secondary" block onClick={onClose}>Got it</Button>
      </div>
    </ResponsiveModal>
  );
}

/** The week to work on now: its habit, what counts, progress, one action. */
function ThisWeek({ week, routes, behind }) {
  const action = weekAction(week);
  // Behind: this is an older week still open; it keeps counting.
  const label = behind ? "Catch up" : "This week";
  return (
    <section className="ec-prog__now" aria-label={label}>
      <p className="ec-prog__now-label">{label}</p>
      <p className="ec-prog__now-title">Week {week.week} · {week.habit}</p>
      <p className="ec-prog__now-hint">{WEEK_HINTS[week.week]}</p>
      <div className="ec-prog__now-row">
        <span className="ec-prog__now-count">{week.progress}/{week.target} {week.unit}</span>
        {action?.kind === "trade" && <Button as={Link} href={routes.uploadTrade} size="sm">{action.label}</Button>}
        {action?.kind === "reflection" && <Button as={Link} href="/reflection" size="sm">{action.label}</Button>}
        {action?.kind === "none" && <span className="ec-prog__now-note">{action.label}</span>}
      </div>
    </section>
  );
}

function WeekRow({ week, introDay }) {
  const done = week.status === "done";
  const locked = !introDay && week.status === "locked";
  return (
    <li style={rowStyle}>
      <span
        aria-hidden="true"
        style={{
          width: 28, height: 28, borderRadius: 999, flexShrink: 0, display: "grid", placeItems: "center", fontSize: 13, fontWeight: 800,
          background: done ? GOLD : "var(--ec-surface-2, #EEF2F6)", color: done ? "#fff" : "var(--ec-text-2)",
        }}
      >
        {done ? <Check size={15} strokeWidth={3} /> : week.week}
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "block", fontSize: 14, fontWeight: 700, color: locked ? "var(--ec-text-2)" : "var(--ec-text)" }}>Week {week.week} · {week.title}</span>
        <span style={{ display: "block", fontSize: 12.5, color: "var(--ec-text-2)" }}>{week.habit}</span>
        {introDay && WEEK_HINTS[week.week] && <span className="ec-prog__hint">{WEEK_HINTS[week.week]}</span>}
      </span>
      <span style={{ fontSize: 12.5, fontWeight: 700, color: done ? GOLD : "var(--ec-text-2)", whiteSpace: "nowrap" }}>
        {introDay ? `Day ${introDay}` : weekLine(week)}
      </span>
    </li>
  );
}

export default function DisciplineProgrammeCard() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: KEY, queryFn: ({ signal }) => getProgramme(signal), staleTime: 60 * 1000, retry: false });
  const refresh = (data) => {
    queryClient.setQueryData(KEY, data);
    queryClient.invalidateQueries({ queryKey: MISSIONS_KEY });
  };
  const start = useMutation({ mutationFn: startProgramme, onSuccess: refresh });
  const leave = useMutation({ mutationFn: leaveProgramme, onSuccess: (data) => { setConfirmLeave(false); refresh(data); } });
  const [guideOpen, setGuideOpen] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const { currentMarket } = useMarket();
  const routes = marketRoutes(currentMarket);

  if (query.isLoading) return <Card><Placeholder height={120} radius={12} /></Card>;
  const view = programmeView(query.data);
  if (view.kind === "hidden") return null;

  const header = (sub) => (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
      <span aria-hidden="true" style={{ width: 36, height: 36, borderRadius: 10, display: "grid", placeItems: "center", background: "rgba(183,121,31,0.12)", color: GOLD }}>
        <Medal size={19} />
      </span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 16, fontWeight: 800 }}>30-Day Discipline Programme<PlanBadge feature="disciplineProgramme" /></div>
        {sub && <div style={{ fontSize: 13, color: "var(--ec-text-2)" }}>{sub}</div>}
      </div>
    </div>
  );

  if (view.kind === "locked") {
    return (
      <Card>
        {header("4 guided weeks, one habit each, and a badge at the end.")}
        <LockedFeature
          compact
          tierLabel="Elite"
          from="discipline-programme"
          text="Protect capital, follow your plan, stay calm, close every day."
        />
      </Card>
    );
  }

  if (view.kind === "paused") {
    return (
      <Card>
        {header(view.deadline)}
        <LockedFeature
          compact
          tierLabel="Elite"
          from="discipline-programme-paused"
          text={view.line}
        />
      </Card>
    );
  }

  if (view.kind === "completed") {
    return (
      <Card>
        {header(view.finishedOn ? `Finished ${view.finishedOn}` : null)}
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 8, padding: 14, borderRadius: 14, background: "rgba(183,121,31,0.1)", border: `1px solid ${GOLD}` }}>
          <Award size={30} color={GOLD} aria-hidden="true" />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: GOLD }}>{view.badge?.label || "30-Day Discipline"}</div>
            <div style={{ fontSize: 13, color: "var(--ec-text-2)" }}>All four weeks done. That&apos;s real discipline.</div>
          </div>
          <Button variant="secondary" onClick={() => start.mutate()} loading={start.isPending}>Start again</Button>
        </div>
      </Card>
    );
  }

  if (view.kind === "intro" || view.kind === "expired") {
    return (
      <Card>
        {header(view.kind === "expired" ? `Programme ended — ${view.doneLine}. Start again any time.` : "4 guided weeks, one habit each. Finish all four for the badge.")}
        <ul className="ec-prog__intro">
          {INTRO_LINES.map((line) => <li key={line}><Check size={14} strokeWidth={3} aria-hidden="true" />{line}</li>)}
        </ul>
        {view.kind === "intro" && (
          <ol style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>
            {view.weeks.map((w) => <WeekRow key={w.week} week={w} introDay={w.day} />)}
          </ol>
        )}
        <div className="ec-prog__foot">
          <Button onClick={() => start.mutate()} loading={start.isPending}>Start my 30 days</Button>
          <Button variant="ghost" size="sm" onClick={() => setGuideOpen(true)}>How it works</Button>
        </div>
        {start.isError && <p role="alert" style={{ margin: "8px 0 0", fontSize: 13, color: "var(--ec-danger, #D63B3B)" }}>{"Couldn't start right now. Please try again."}</p>}
        <HowItWorks open={guideOpen} onClose={() => setGuideOpen(false)} />
      </Card>
    );
  }

  const now = currentWeek(view.weeks);
  return (
    <Card>
      {header(view.deadlineLine ? `${view.deadlineLine} · ${view.doneLine}` : `${view.dayLine} · ${view.doneLine}`)}
      {now && <ThisWeek week={now} routes={routes} behind={view.behind} />}
      <ol style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>
        {view.weeks.map((w) => <WeekRow key={w.week} week={w} />)}
      </ol>
      <div className="ec-prog__foot">
        <Button variant="ghost" size="sm" onClick={() => setGuideOpen(true)}>How it works</Button>
        <Button variant="ghost" size="sm" onClick={() => setConfirmLeave(true)} disabled={leave.isPending}>Leave programme</Button>
      </div>
      <HowItWorks open={guideOpen} onClose={() => setGuideOpen(false)} />
      <ResponsiveModal open={confirmLeave} onClose={() => setConfirmLeave(false)} title="Leave the programme?" width={420}>
        <p className="ec-prog__confirm">
          You&apos;ll lose your progress ({view.weeksDone} of 4 weeks done). Starting again begins at day 1.
        </p>
        {leave.isError && <p role="alert" className="ec-prog__confirm">{"Couldn't leave right now. Please try again."}</p>}
        <div className="ec-prog__confirm-actions">
          <Button variant="danger" onClick={() => leave.mutate()} loading={leave.isPending}>Leave</Button>
          <Button onClick={() => setConfirmLeave(false)}>Stay</Button>
        </div>
      </ResponsiveModal>
    </Card>
  );
}
