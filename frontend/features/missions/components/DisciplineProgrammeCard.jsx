"use client";

// 30-Day Discipline Programme card (build-plan job 27, Elite) — top of the
// Missions page. Four guided weeks built on missions, a badge at the end.

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, Check, Lock, Medal } from "lucide-react";
import { Button, Card, Placeholder } from "@/features/shared/components/ui";
import { getProgramme, leaveProgramme, startProgramme } from "@/features/missions/api/missionsApi";
import { MISSIONS_KEY } from "@/features/missions/hooks/useMissions";
import { programmeView, weekLine } from "@/features/missions/utils/programme.mjs";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

const KEY = [...MISSIONS_KEY, "programme"];
const GOLD = "#B7791F";

const rowStyle = { display: "flex", alignItems: "center", gap: 12, padding: "10px 0", borderTop: "1px solid var(--ec-border)" };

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
  const leave = useMutation({ mutationFn: leaveProgramme, onSuccess: refresh });

  if (query.isLoading) return <Card><Placeholder height={120} radius={12} /></Card>;
  const view = programmeView(query.data);
  if (view.kind === "hidden") return null;

  const header = (sub) => (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
      <span aria-hidden="true" style={{ width: 36, height: 36, borderRadius: 10, display: "grid", placeItems: "center", background: "rgba(183,121,31,0.12)", color: GOLD }}>
        <Medal size={19} />
      </span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 16, fontWeight: 800 }}>30-Day Discipline Programme</div>
        {sub && <div style={{ fontSize: 13, color: "var(--ec-text-2)" }}>{sub}</div>}
      </div>
    </div>
  );

  if (view.kind === "locked") {
    return (
      <Card>
        {header("4 guided weeks, one habit each, and a badge at the end.")}
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 8, padding: 12, borderRadius: 12, background: "var(--ec-accent-soft)", color: "var(--ec-accent-text)", fontSize: 13, fontWeight: 600 }}>
          <Lock size={16} aria-hidden="true" />
          <span style={{ flex: "1 1 180px" }}>Part of Elite: protect capital, follow your plan, stay calm, close every day.</span>
          <Link href={pricingHref("elite", "discipline-programme")} style={{ padding: "8px 14px", borderRadius: 10, background: "var(--ec-accent)", color: "#fff", fontWeight: 800, textDecoration: "none" }}>Unlock with Elite</Link>
        </div>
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
        {view.kind === "intro" && (
          <ol style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>
            {view.weeks.map((w) => <WeekRow key={w.week} week={w} introDay={w.day} />)}
          </ol>
        )}
        <div style={{ marginTop: 12 }}>
          <Button onClick={() => start.mutate()} loading={start.isPending}>Start my 30 days</Button>
          {start.isError && <p role="alert" style={{ margin: "8px 0 0", fontSize: 13, color: "var(--ec-danger, #D63B3B)" }}>{"Couldn't start right now. Please try again."}</p>}
        </div>
      </Card>
    );
  }

  return (
    <Card>
      {header(`${view.dayLine} · ${view.doneLine}`)}
      <ol style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>
        {view.weeks.map((w) => <WeekRow key={w.week} week={w} />)}
      </ol>
      <div style={{ marginTop: 10, textAlign: "right" }}>
        <button
          type="button"
          onClick={() => { if (window.confirm("Leave the programme? Its open week missions will be archived.")) leave.mutate(); }}
          disabled={leave.isPending}
          style={{ border: 0, background: "none", color: "var(--ec-text-2)", fontSize: 12.5, cursor: "pointer", textDecoration: "underline" }}
        >
          Leave programme
        </button>
      </div>
    </Card>
  );
}
