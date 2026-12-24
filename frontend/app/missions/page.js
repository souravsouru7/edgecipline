"use client";

import { Suspense, useState } from "react";
import { Target, Sparkles, Search } from "lucide-react";
import CustomMissionCard from "@/features/missions/components/CustomMissionCard";
import BrowseMissionCard from "@/features/missions/components/BrowseMissionCard";
import PageHeader from "@/features/shared/components/PageHeader";
import YouTabs from "@/features/you/components/YouTabs";
import { Button, Card, EmptyState, ErrorState, FeatureGuide, FeatureHint, Placeholder, SegmentedControl } from "@/features/shared/components/ui";
import { useActiveMissions, useMissionStats, useGetRecommendations, useMissionTemplates } from "@/features/missions/hooks/useMissions";
import MissionCard from "@/features/missions/components/MissionCard";
import MissionHistory from "@/features/missions/components/MissionHistory";
import DisciplineProgrammeCard from "@/features/missions/components/DisciplineProgrammeCard";
import { ownActiveMissions } from "@/features/missions/utils/programme.mjs";
import {
  MAX_RUNNING, browseSections, categoryOptions, countLabel, emptyCheckLine, isPick, planLine, suggestions,
} from "@/features/missions/utils/missionList.mjs";
import { useEntitlement } from "@/features/premium/hooks/useEntitlement";

// Shown until the user has started a mission.
function HowItWorks() {
  return (
    <Card>
      <div className="ec-disc__row-title">How missions work</div>
      <ol className="ec-mission__how">
        <li><span className="ec-mission__how-num" aria-hidden="true">1</span><span><strong>Pick a habit.</strong> Tap Check my trades for the ones you need most, or choose from Browse.</span></li>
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
  const [category, setCategory] = useState("all");

  const { data: activeMissionsData, isLoading: loadingActive, isError: activeFailed, refetch: reloadActive } = useActiveMissions();
  const { data: stats } = useMissionStats();
  const { data: templatesData, isLoading: loadingTemplates, isError: templatesFailed, refetch: reloadTemplates } = useMissionTemplates();
  const getRecommendations = useGetRecommendations();
  const ownMissions = useEntitlement("missions", "custom");

  const allMissions = activeMissionsData?.data || [];
  const activeMissions = allMissions.filter((m) => m.status === "active");
  const suggested = suggestions(allMissions);
  const picks = suggested.filter(isPick);
  const templates = templatesData?.data || [];
  const counts = stats?.data || {};
  const runningTemplateIds = new Set(activeMissions.map((m) => String(m.templateId)));
  // Programme weeks don't use the trader's own 3 slots.
  const full = ownActiveMissions(allMissions).length >= MAX_RUNNING;
  const inPlan = planLine(templates, { ownMissions: ownMissions.allowed });

  // A category chosen in Browse must not quietly shorten the list next time.
  const openTab = (next) => { setTab(next); setCategory("all"); };
  const checkTrades = () => getRecommendations.mutate({}, {
    onSuccess: (res) => { if (res?.assigned?.length) openTab("recommended"); },
  });
  // The check answered but saved nothing (e.g. fewer than 3 trades in 30 days).
  const checkEmpty = getRecommendations.isSuccess && !(getRecommendations.data?.assigned?.length);
  const checkNote = getRecommendations.isError ? (
    <p className="ec-streak__err" role="alert">{"Couldn't check your trades right now. Try again."}</p>
  ) : checkEmpty ? (
    <p className="ec-disc__row-meta ec-mission__analyse-note" role="status">{emptyCheckLine(getRecommendations.data)}</p>
  ) : null;

  const checkCta = !loadingActive && !activeFailed && picks.length === 0 && !full && (
    <Card>
      <div className="ec-mission__cta">
        <span className="ec-mission__cta-icon" aria-hidden="true"><Sparkles size={18} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="ec-disc__row-title">Get missions picked for you</div>
          <div className="ec-disc__row-meta">We look at your last 30 days of trades and pick the habits that cost you most.</div>
          {checkNote}
        </div>
        <Button onClick={checkTrades} loading={getRecommendations.isPending}>Check my trades</Button>
      </div>
      {checkEmpty && (
        <div className="ec-mission__analyse-action">
          <Button size="sm" variant="secondary" onClick={() => openTab("browse")}>Browse missions</Button>
        </div>
      )}
    </Card>
  );
  const fullNote = full && (
    <p className="ec-mission__note" role="status"><span>{`You have ${MAX_RUNNING} missions running. Finish or skip one to start another.`}</span></p>
  );
  const activeError = (
    <Card><ErrorState title="Couldn't load your missions" onRetry={() => reloadActive()} /></Card>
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
          <div><strong className="ec-tone--warn">{activeMissionsData ? activeMissions.length : counts.active ?? 0}</strong><span>Active</span></div>
          <div><strong>{counts.archived ?? 0}</strong><span>Archived</span></div>
        </div>

        {!loadingActive && !activeFailed && activeMissions.length === 0 && (counts.completed ?? 0) === 0 && <HowItWorks />}

        <DisciplineProgrammeCard />

        <CustomMissionCard onCreated={() => openTab("recommended")} />

        {checkCta}

        <div className="ec-mission__tabs">
          <SegmentedControl
            mode="tabs"
            label="Missions view"
            value={tab}
            onChange={openTab}
            options={[
              { value: "active", label: countLabel("Active", activeMissions.length) },
              { value: "recommended", label: countLabel("For you", suggested.length) },
              { value: "browse", label: countLabel("Browse", templates.length) },
              { value: "history", label: "History" },
            ]}
          />
        </div>

        {tab === "active" && (
          loadingActive ? <Loading /> : activeFailed ? activeError : activeMissions.length === 0 ? (
            <Card>
              <EmptyState
                icon={<Target size={22} />}
                title="No active missions"
                body="Pick a habit from Browse to start. It tracks itself as you log trades."
                action={<Button onClick={() => openTab("browse")}>Browse missions</Button>}
              />
            </Card>
          ) : (
            <div className="ec-mission__list">
              {activeMissions.map((m) => <MissionCard key={m.id} mission={m} showActions />)}
            </div>
          )
        )}

        {tab === "recommended" && (
          loadingActive ? <Loading /> : activeFailed ? activeError : suggested.length === 0 ? (
            <Card>
              <EmptyState
                icon={<Sparkles size={22} />}
                title="No picks yet"
                body={full ? `You have ${MAX_RUNNING} missions running. Finish or skip one, then check your trades for the next.` : "Tap Check my trades above to get missions based on your own trading."}
              />
            </Card>
          ) : (
            <>
              {picks.length > 0 && (
                <>
                  <div className="ec-mission__note">
                    <span>{`Up to ${MAX_RUNNING} picks from your last 30 days of trades.${templates.length ? ` See all ${templates.length} in Browse.` : ""}`}</span>
                    <Button size="sm" variant="secondary" onClick={checkTrades} loading={getRecommendations.isPending}>Check again</Button>
                  </div>
                  {checkNote}
                </>
              )}
              {fullNote}
              <div className="ec-mission__list">
                {suggested.map((m) => <MissionCard key={m.id} mission={m} full={full} showActions />)}
              </div>
            </>
          )
        )}

        {tab === "browse" && (
          loadingTemplates ? <Loading /> : templatesFailed ? (
            <Card><ErrorState title="Couldn't load the missions" onRetry={() => reloadTemplates()} /></Card>
          ) : templates.length === 0 ? (
            <Card><EmptyState icon={<Search size={22} />} title="No missions right now" body="New missions will show up here." /></Card>
          ) : (
            <>
              <div className="ec-mission__cats" role="group" aria-label="Category">
                {categoryOptions(templates).map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    aria-pressed={category === c.value}
                    className={`ec-mission__cat ec-focusable${category === c.value ? " is-on" : ""}`}
                    onClick={() => setCategory(c.value)}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              {inPlan && <p className="ec-mission__note"><span>{`${inPlan} Run up to ${MAX_RUNNING} at a time.`}</span></p>}
              {fullNote}
              <div>
                {browseSections(templates, picks, category).map((section) => (
                  <section key={section.key} aria-label={section.title || "Missions"}>
                    {section.title && <h2 className="ec-mission__section">{section.title}</h2>}
                    <div className="ec-mission__list">
                      {section.items.map(({ template, reason }) => (
                        <BrowseMissionCard
                          key={template._id}
                          template={template}
                          reason={reason}
                          full={full}
                          running={runningTemplateIds.has(String(template._id))}
                          onStarted={() => openTab("active")}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </>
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
