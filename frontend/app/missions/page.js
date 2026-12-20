"use client";

import { Suspense, useState } from "react";
import { Target, Sparkles, Search } from "lucide-react";
import CustomMissionCard from "@/features/missions/components/CustomMissionCard";
import BrowseMissionCard from "@/features/missions/components/BrowseMissionCard";
import PageHeader from "@/features/shared/components/PageHeader";
import YouTabs from "@/features/you/components/YouTabs";
import { Button, Card, EmptyState, FeatureGuide, FeatureHint, Placeholder, SegmentedControl } from "@/features/shared/components/ui";
import { useActiveMissions, useMissionStats, useGetRecommendations, useMissionTemplates } from "@/features/missions/hooks/useMissions";
import MissionCard from "@/features/missions/components/MissionCard";
import MissionHistory from "@/features/missions/components/MissionHistory";
import DisciplineProgrammeCard from "@/features/missions/components/DisciplineProgrammeCard";
import { ownActiveMissions } from "@/features/missions/utils/programme.mjs";

const CATEGORIES = [
  { value: "all", label: "All" },
  { value: "risk_management", label: "Risk" },
  { value: "discipline", label: "Discipline" },
  { value: "psychology", label: "Psychology" },
  { value: "journal", label: "Journal" },
  { value: "strategy", label: "Strategy" },
];

// Shown until the user has started a mission.
function HowItWorks() {
  return (
    <Card>
      <div className="ec-disc__row-title">How missions work</div>
      <ol className="ec-mission__how">
        <li><span className="ec-mission__how-num" aria-hidden="true">1</span><span><strong>Pick a habit</strong> from Browse below and tap Start mission.</span></li>
        <li><span className="ec-mission__how-num" aria-hidden="true">2</span><span><strong>Trade and journal as usual.</strong> Progress updates by itself — nothing to tick.</span></li>
        <li><span className="ec-mission__how-num" aria-hidden="true">3</span><span><strong>Reach the target</strong> to complete it. You can run up to 3 at a time.</span></li>
      </ol>
    </Card>
  );
}

function Loading() {
  return (
    <div className="ec-disc__stack" aria-busy="true">
      <Placeholder height={96} radius={14} />
      <Placeholder height={96} radius={14} />
    </div>
  );
}

export default function MissionsPage() {
  const [tab, setTab] = useState("active");
  const [categoryKey, setCategoryKey] = useState("all");
  const category = categoryKey === "all" ? null : categoryKey;

  const { data: activeMissionsData, isLoading: loadingActive } = useActiveMissions();
  const { data: stats } = useMissionStats();
  const { data: templatesData, isLoading: loadingTemplates } = useMissionTemplates({ category });
  const getRecommendations = useGetRecommendations();

  const allMissions = activeMissionsData?.data || [];
  const activeMissions = allMissions.filter((m) => m.status === "active");
  const availableMissions = allMissions.filter((m) => m.status === "available");
  const visibleRecommended = availableMissions.filter((m) => !category || m.category === category);
  const templates = (templatesData?.data || []).filter((t) => !category || t.category === category);
  const counts = stats?.data || {};
  const runningTemplateIds = new Set(activeMissions.map((m) => String(m.templateId)));
  // Analyse answered but found nothing (e.g. fewer than 3 trades in 30 days).
  const analyseResult = getRecommendations.data;
  const analyseEmpty = getRecommendations.isSuccess && !(analyseResult?.assigned?.length);
  const runAnalyse = () => getRecommendations.mutate({}, {
    onSuccess: (res) => { if (res?.assigned?.length) setTab("recommended"); },
  });

  // Programme weeks don't use the user's own 3 active mission slots.
  const analyzeCta = availableMissions.length === 0 && ownActiveMissions(allMissions).length < 3 && (
    <Card>
      <div className="ec-mission__cta">
        <span className="ec-mission__cta-icon" aria-hidden="true"><Sparkles size={18} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="ec-disc__row-title">Get missions picked for you</div>
          <div className="ec-disc__row-meta">Your coach looks at your recent trading and suggests the habits worth building.</div>
          {getRecommendations.isError && <p className="ec-streak__err" role="alert">{"Couldn't analyse right now. Try again."}</p>}
          {analyseEmpty && (
            <p className="ec-disc__row-meta ec-mission__analyse-note" role="status">
              {analyseResult?.profile?.insufficient
                ? `Your coach needs at least 3 trades from the last 30 days (you have ${analyseResult.profile.tradeCount ?? 0}). Until then, pick one yourself from Browse.`
                : "Nothing new to suggest right now. Pick one yourself from Browse."}
            </p>
          )}
        </div>
        <Button onClick={runAnalyse} loading={getRecommendations.isPending}>Analyse</Button>
      </div>
      {analyseEmpty && (
        <div className="ec-mission__analyse-action">
          <Button size="sm" variant="secondary" onClick={() => setTab("browse")}>Browse missions</Button>
        </div>
      )}
    </Card>
  );

  return (
    <div className="ec-app ec-home">
      <PageHeader themed showMarketSwitcher title="Missions" />
      <main className="ec-page ec-disc">
        <YouTabs />
        <div className="ec-log__head">
          <div style={{ minWidth: 0 }}>
            <h1 className="ec-log__title">Missions<FeatureGuide id="missions" /></h1>
            <FeatureHint id="missions" />
            <p className="ec-log__sub">Small, measurable habits that build discipline.</p>
          </div>
        </div>

        <div className="ec-mission__stats">
          <div><strong className="ec-tone--good">{counts.completed ?? 0}</strong><span>Completed</span></div>
          <div><strong className="ec-tone--warn">{counts.active ?? 0}</strong><span>Active</span></div>
          <div><strong>{counts.archived ?? 0}</strong><span>Archived</span></div>
        </div>

        {!loadingActive && activeMissions.length === 0 && (counts.completed ?? 0) === 0 && <HowItWorks />}

        <DisciplineProgrammeCard />

        <CustomMissionCard onCreated={() => setTab("recommended")} />

        {analyzeCta}

        <div className="ec-mission__tabs">
          <SegmentedControl
            mode="tabs"
            label="Missions view"
            value={tab}
            onChange={setTab}
            options={[
              { value: "active", label: `Active${activeMissions.length ? ` (${activeMissions.length})` : ""}` },
              { value: "recommended", label: `For you${availableMissions.length ? ` (${availableMissions.length})` : ""}` },
              { value: "browse", label: "Browse" },
              { value: "history", label: "History" },
            ]}
          />
        </div>

        {(tab === "browse" || tab === "recommended") && (
          <div className="ec-mission__cats" role="group" aria-label="Category">
            {CATEGORIES.map((c) => (
              <button
                key={c.value}
                type="button"
                aria-pressed={categoryKey === c.value}
                className={`ec-mission__cat ec-focusable${categoryKey === c.value ? " is-on" : ""}`}
                onClick={() => setCategoryKey(c.value)}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}

        {tab === "active" && (
          loadingActive ? <Loading /> : activeMissions.length === 0 ? (
            <Card>
              <EmptyState
                icon={<Target size={22} />}
                title="No active missions"
                body="Pick a habit from Browse to start. It tracks itself as you log trades."
                action={<Button onClick={() => setTab("browse")}>Browse missions</Button>}
              />
            </Card>
          ) : (
            <div className="ec-disc__stack" style={{ gap: 10 }}>
              {activeMissions.map((m) => <MissionCard key={m.id} mission={m} showActions />)}
            </div>
          )
        )}

        {tab === "recommended" && (
          loadingActive ? <Loading /> : visibleRecommended.length === 0 ? (
            <Card>
              <EmptyState
                icon={<Sparkles size={22} />}
                title={availableMissions.length ? "Nothing in this category" : "No suggestions yet"}
                body={availableMissions.length ? "Pick another category to see the rest." : "Tap Analyse above to get missions based on your trading."}
              />
            </Card>
          ) : (
            <div className="ec-disc__stack" style={{ gap: 10 }}>
              {visibleRecommended.map((m) => <MissionCard key={m.id} mission={m} showActions />)}
            </div>
          )
        )}

        {tab === "browse" && (
          loadingTemplates ? <Loading /> : templates.length === 0 ? (
            <Card><EmptyState icon={<Search size={22} />} title="No missions here" body="Try another category." /></Card>
          ) : (
            <div className="ec-disc__stack" style={{ gap: 10 }}>
              {templates.map((t) => (
                <BrowseMissionCard key={t._id} template={t} running={runningTemplateIds.has(String(t._id))} onStarted={() => setTab("active")} />
              ))}
            </div>
          )
        )}

        {tab === "history" && (
          <Suspense fallback={<Loading />}>
            <MissionHistory />
          </Suspense>
        )}
      </main>
    </div>
  );
}
