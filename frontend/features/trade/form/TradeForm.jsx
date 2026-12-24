"use client";

import "./tradeForm.css";
import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Camera, ChevronDown } from "lucide-react";
import PageHeader from "@/features/shared/components/PageHeader";
import {
  Button, ErrorState, FeatureGuide, FeatureHint, Field, Input, Placeholder, SegmentedControl, Select, Textarea,
} from "@/features/shared/components/ui";
import { Chip, ChipGroup } from "@/features/shared/components/ui/Chip";
import SetupChecklist from "@/features/trade/components/SetupChecklist";
import TradeEvidenceSection from "@/features/trade/components/TradeEvidenceSection";
import TradeLimitDialog from "@/features/trade/components/TradeLimitDialog";
import LastFreeTradeSheet from "@/features/trade/components/LastFreeTradeSheet";
import LoggedSheet from "@/features/trade/components/LoggedSheet";
import TradeQuotaPill from "@/features/trade/components/TradeQuotaPill";
import RiskLimitsPrompt from "@/features/settings/components/RiskLimitsPrompt";
import { getTodayInputValue } from "@/features/trade/lib/dateInput";
import { blockInvalidNumberKeys } from "@/features/trade/lib/numericInput";
import { CONFIDENCE, EMOTIONS, ENTRY_BASIS, MOODS, mistakeOptions } from "@/features/trade/data/tradeTags.mjs";
import { INDIAN, UNDERLYINGS, isEquityOf, isIndian, profitIsTyped } from "./tradeFormState.mjs";
import { tradeViewPath, useTradeForm } from "./useTradeForm";

const SECTIONS = [
  { id: "trade", title: "Trade", sub: "What you traded and the result" },
  { id: "risk", title: "Risk", sub: "Stop, target and the setup you followed" },
  { id: "review", title: "Review", sub: "How you felt and what you learned" },
];

const SECTION_OF = {
  stopLoss: "risk", takeProfit: "risk", riskRewardRatio: "risk", riskRewardCustom: "risk", expiryDate: "risk",
  tradeType: "risk", strategy: "risk", strategyCustom: "risk", setup: "risk",
  mood: "review", confidence: "review", emotionalTags: "review", entryBasis: "review", entryBasisCustom: "review",
  mistakeTag: "review", lesson: "review", wouldRetake: "review", tradeQuality: "review", notes: "review",
};
const sectionOf = (field) => SECTION_OF[field] || "trade";

const RR_OPTIONS = ["1:1", "1:1.5", "1:2", "1:3", "1:4", "1:5"];
const QUALITY = [
  { value: "Great", hint: "Followed the plan", tone: "accent" },
  { value: "Average", hint: "Partly", tone: "warning" },
  { value: "Poor", hint: "Broke the rules", tone: "loss" },
];
const SECTORS = ["IT", "Banking", "Pharma", "Auto", "FMCG", "Metal", "Energy", "Infra", "Telecom", "Realty", "Other"];

function Section({ id, title, sub, open, onToggle, errorCount, children }) {
  return (
    <details className="ec-tform__section ec-card" open={open} onToggle={(e) => onToggle(id, e.currentTarget.open)}>
      <summary className="ec-tform__summary">
        <span className="ec-tform__summary-text">
          <span className="ec-tform__summary-title">{title}</span>
          <span className="ec-tform__summary-sub">{sub}</span>
        </span>
        {errorCount > 0 && <span className="ec-tform__summary-err">{errorCount === 1 ? "1 to fix" : `${errorCount} to fix`}</span>}
        <ChevronDown size={18} aria-hidden="true" className="ec-tform__chev" />
      </summary>
      <div className="ec-tform__body">{children}</div>
    </details>
  );
}

const numberProps = (integer = false) => ({
  type: "text",
  inputMode: integer ? "numeric" : "decimal",
  autoComplete: "off",
  onKeyDown: blockInvalidNumberKeys,
  mono: true,
});

/** "2 lots × 65 = 130 units", so the size behind the P&L is never hidden. */
function lotSizeHint(trade) {
  const lots = Number(trade.quantity);
  const size = Number(trade.lotSize);
  if (!(size > 0)) return "Units in one lot. Your broker shows it.";
  if (!(lots > 0)) return `1 lot = ${size} units`;
  return `${lots} ${lots === 1 ? "lot" : "lots"} × ${size} = ${lots * size} units`;
}

/**
 * The one trade form. Forex and Indian (options / stocks), Add and Edit.
 * @param {{ market: string, mode?: "add"|"edit", tradeId?: string, initialInstrumentType?: string, onboardingMode?: boolean }} props
 */
export default function TradeForm({ market, mode = "add", tradeId, initialInstrumentType, onboardingMode = false }) {
  const router = useRouter();
  const f = useTradeForm({ market, mode, tradeId, initialInstrumentType, onboardingMode });
  const { trade, errors, onChange, instrumentType } = f;
  const indian = isIndian(market);
  const equity = isEquityOf(market, instrumentType);
  const editing = mode === "edit";
  const evidenceRef = useRef(null);
  const fileRef = useRef(null);
  const [open, setOpen] = useState({ trade: true, risk: true, review: true });
  const currency = indian ? "₹" : "$";

  const errorCounts = useMemo(() => {
    const counts = { trade: 0, risk: 0, review: 0 };
    Object.keys(errors).forEach((k) => { counts[sectionOf(k)] += 1; });
    return counts;
  }, [errors]);

  const toggleSection = (key, isOpen) => setOpen((prev) => (prev[key] === isOpen ? prev : { ...prev, [key]: isOpen }));
  // A section holding an error is always open, so "jump to the first error" lands on a visible field.
  const isOpen = (key) => open[key] || errorCounts[key] > 0;
  const typedPnl = profitIsTyped(trade, market, instrumentType, mode);
  const pnl = Number(trade.profit);
  const pnlTone = trade.profit === "" || Number.isNaN(pnl) ? "" : pnl >= 0 ? "ec-tform__pnl--profit" : "ec-tform__pnl--loss";
  const backHref = editing && tradeId ? tradeViewPath(market, tradeId) : (indian ? "/indian-market/trades" : "/trades");
  const busy = f.saving || f.uploadingScreenshot;

  const onSubmit = (e) => {
    e.preventDefault();
    f.submit({
      commitEvidence: evidenceRef.current?.hasPending() ? () => evidenceRef.current.commitPending() : undefined,
    });
  };

  const onCancel = () => { if (f.confirmLeave()) router.push(backHref); };

  if (editing && f.loadError) {
    const notFound = f.loadError?.status === 404;
    return (
      <div className="ec-app ec-home">
        <PageHeader showMarketSwitcher={false} title="Edit trade" />
        <main className="ec-page ec-edit">
          <ErrorState
            title={notFound ? "Trade not found" : "Couldn't load this trade"}
            body={notFound ? "It may have been deleted." : "Check your connection and try again."}
            onRetry={notFound ? undefined : f.reload}
          />
        </main>
      </div>
    );
  }

  const title = editing ? "Edit trade" : indian ? (equity ? "Log a stock trade" : "Log an options trade") : "Log a Forex trade";

  return (
    <div className="ec-app ec-home">
      <PageHeader showMarketSwitcher={false} title={editing ? "Edit trade" : "Log trade"} />
      <main className="ec-page ec-edit ec-tform">
        {!editing && <RiskLimitsPrompt market={indian ? INDIAN : "Forex"} disabled={onboardingMode} />}

        <div className="ec-edit__head ec-tform__head">
          <div>
            <h1 className="ec-edit__title">{title}{!editing && <FeatureGuide id="logTrade" />}</h1>
            {!editing && <FeatureHint id="logTrade" />}
            <p className="ec-edit__sub">
              {editing ? "Change anything, then save." : "Trade and Risk take a minute. Review is where the learning is."}
            </p>
            {!editing && <div className="ec-tform__quota"><TradeQuotaPill marketType={market} /></div>}
          </div>
          <Link href={backHref} className="ec-psy__back ec-focusable">
            <ArrowLeft size={16} aria-hidden="true" /> {editing ? "Back to trade" : "Journal"}
          </Link>
        </div>

        {f.loading ? (
          <div className="ec-tform__loading" aria-busy="true" aria-label="Loading trade">
            {[0, 1, 2, 3, 4, 5].map((i) => <Placeholder key={i} height={44} radius={10} />)}
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="ec-tform__form">
            {indian && !editing && (
              <SegmentedControl
                label="Instrument"
                block
                value={instrumentType}
                onChange={f.setInstrumentType}
                options={[{ value: "OPTION", label: "Options" }, { value: "EQUITY", label: "Stocks (intraday)" }]}
              />
            )}

            {/* ── Trade ── */}
            <Section {...SECTIONS[0]} open={isOpen("trade")} onToggle={toggleSection} errorCount={errorCounts.trade}>
              {!indian && (
                <Field label="Pair" required error={errors.pair}>
                  <Input name="pair" value={trade.pair} onChange={onChange} placeholder="EURUSD" autoComplete="off" mono />
                </Field>
              )}
              {indian && equity && (
                <div className="ec-tform__grid">
                  <Field label="Stock symbol" required error={errors.stockSymbol}>
                    <Input name="stockSymbol" value={trade.stockSymbol} onChange={onChange} placeholder="RELIANCE" autoComplete="off" mono />
                  </Field>
                  <Field label="Exchange">
                    <Select name="exchange" value={trade.exchange} onChange={onChange}>
                      <option value="NSE">NSE</option>
                      <option value="BSE">BSE</option>
                    </Select>
                  </Field>
                </div>
              )}
              {indian && !equity && (
                <>
                  <div className="ec-tform__grid">
                    <Field label="Underlying" required error={errors.underlying}>
                      <Select name="underlying" value={trade.underlying} onChange={onChange}>
                        {UNDERLYINGS.map((u) => <option key={u} value={u}>{u === "Other" ? "Other…" : u}</option>)}
                      </Select>
                    </Field>
                    {trade.underlying === "Other" && (
                      <Field label="Symbol" required error={errors.underlyingOther}>
                        <Input name="underlyingOther" value={trade.underlyingOther} onChange={onChange} placeholder="RELIANCE" mono />
                      </Field>
                    )}
                  </div>
                  <div className="ec-tform__grid">
                    <Field label="Strike" required error={errors.strikePrice}>
                      <Input name="strikePrice" value={trade.strikePrice} onChange={onChange} placeholder="26100" {...numberProps(true)} />
                    </Field>
                    <Field label="Call / put">
                      <SegmentedControl
                        label="Call or put"
                        block
                        value={trade.optionType}
                        onChange={(v) => f.setField("optionType", v)}
                        options={[{ value: "CE", label: "CE" }, { value: "PE", label: "PE" }]}
                      />
                    </Field>
                  </div>
                </>
              )}

              <div className="ec-tform__grid">
                <Field label="Side">
                  <SegmentedControl
                    label="Side"
                    block
                    value={trade.type}
                    onChange={(v) => f.setField("type", v)}
                    options={[{ value: "BUY", label: "Long" }, { value: "SELL", label: "Short" }]}
                  />
                </Field>
                {!indian && (
                  <Field label="Lot size" required={!editing} error={errors.lotSize}>
                    <Input name="lotSize" value={trade.lotSize} onChange={onChange} placeholder="0.10" {...numberProps()} />
                  </Field>
                )}
                {indian && equity && (
                  <Field label="Shares" required={!editing} error={errors.sharesQty}>
                    <Input name="sharesQty" value={trade.sharesQty} onChange={onChange} placeholder="100" {...numberProps(true)} />
                  </Field>
                )}
                {indian && !equity && (
                  <Field label="Lots" required={!editing} error={errors.quantity}>
                    <Input name="quantity" value={trade.quantity} onChange={onChange} placeholder="2" {...numberProps(true)} />
                  </Field>
                )}
                {indian && !equity && (
                  <Field label="Lot size" required={!editing} error={errors.lotSize} hint={lotSizeHint(trade)}>
                    <Input name="lotSize" value={trade.lotSize} onChange={onChange} placeholder="500" {...numberProps(true)} />
                  </Field>
                )}
              </div>

              <div className="ec-tform__grid">
                <Field label={equity ? "Average buy price" : indian ? "Entry premium" : "Entry price"} required={!editing} error={errors.entryPrice}>
                  <Input name="entryPrice" value={trade.entryPrice} onChange={onChange} placeholder="0.00" {...numberProps()} />
                </Field>
                <Field label={equity ? "Average sell price" : indian ? "Exit premium" : "Exit price"} required={!editing} error={errors.exitPrice}>
                  <Input name="exitPrice" value={trade.exitPrice} onChange={onChange} placeholder="0.00" {...numberProps()} />
                </Field>
              </div>

              <div className="ec-tform__grid ec-tform__grid--pnl">
                <Field
                  label={`P&L (${currency})`}
                  required={!editing}
                  error={errors.profit}
                  hint={typedPnl ? "No prices on this trade, so type the P&L" : "Worked out from your prices and size"}
                >
                  <Input
                    name="profit"
                    value={trade.profit}
                    onChange={onChange}
                    readOnly={!typedPnl}
                    placeholder={typedPnl ? "-500" : "Fills in from your prices"}
                    className={`ec-tform__pnl ${pnlTone}`}
                    {...numberProps()}
                  />
                </Field>
                {indian ? (
                  <>
                    <Field label="Brokerage" error={errors.brokerage}>
                      <Input name="brokerage" value={trade.brokerage} onChange={onChange} placeholder="0" {...numberProps()} />
                    </Field>
                    <Field label="STT / taxes" error={errors.sttTaxes}>
                      <Input name="sttTaxes" value={trade.sttTaxes} onChange={onChange} placeholder="0" {...numberProps()} />
                    </Field>
                  </>
                ) : (
                  <>
                    <Field label="Commission" error={errors.commission}>
                      <Input name="commission" value={trade.commission} onChange={onChange} placeholder="0" {...numberProps()} />
                    </Field>
                    <Field label="Swap" error={errors.swap}>
                      <Input name="swap" value={trade.swap} onChange={onChange} placeholder="0" {...numberProps()} />
                    </Field>
                  </>
                )}
              </div>

              <div className="ec-tform__grid">
                <Field label="Trade date" required error={errors.tradeDate} hint={f.accountCreatedDate ? `Earliest ${f.accountCreatedDate}` : undefined}>
                  <Input name="tradeDate" type="date" value={trade.tradeDate} onChange={onChange} min={f.accountCreatedDate || undefined} max={getTodayInputValue()} />
                </Field>
                {indian && equity && (
                  <Field label="Sector">
                    <Select name="sector" value={trade.sector} onChange={onChange}>
                      <option value="">Work it out for me</option>
                      {SECTORS.map((s) => <option key={s} value={s}>{s}</option>)}
                    </Select>
                  </Field>
                )}
              </div>
            </Section>

            {/* ── Risk ── */}
            <Section {...SECTIONS[1]} open={isOpen("risk")} onToggle={toggleSection} errorCount={errorCounts.risk}>
              <div className="ec-tform__grid">
                <Field label="Stop loss" error={errors.stopLoss}>
                  <Input name="stopLoss" value={trade.stopLoss} onChange={onChange} {...numberProps()} />
                </Field>
                <Field label="Take profit" error={errors.takeProfit}>
                  <Input name="takeProfit" value={trade.takeProfit} onChange={onChange} {...numberProps()} />
                </Field>
              </div>
              <div className="ec-tform__grid">
                <Field label="Planned risk : reward" required={!editing} error={errors.riskRewardRatio}>
                  <Select name="riskRewardRatio" value={trade.riskRewardRatio} onChange={onChange}>
                    <option value="">Pick one…</option>
                    {RR_OPTIONS.filter((r) => indian || r !== "1:1.5").map((r) => <option key={r} value={r}>{r.replace(":", " : ")}</option>)}
                    <option value="custom">Other…</option>
                  </Select>
                </Field>
                {trade.riskRewardRatio === "custom" && (
                  <Field label="Your risk : reward" required error={errors.riskRewardCustom}>
                    <Input name="riskRewardCustom" value={trade.riskRewardCustom} onChange={onChange} placeholder="1:2.5" mono />
                  </Field>
                )}
              </div>
              {indian && !equity && (
                <div className="ec-tform__grid">
                  <Field label="Expiry" required error={errors.expiryDate}>
                    <Input name="expiryDate" type="date" value={trade.expiryDate} onChange={onChange} />
                  </Field>
                  <Field label="Holding">
                    <Select name="tradeType" value={trade.tradeType} onChange={onChange}>
                      <option value="INTRADAY">Intraday</option>
                      <option value="DELIVERY">Delivery</option>
                      <option value="SWING">Swing</option>
                    </Select>
                  </Field>
                </div>
              )}
              <div className="ec-tform__grid">
                <Field label="Setup" hint={f.setupsLoading ? "Loading your setups…" : undefined}>
                  <Select name="strategy" value={trade.strategy} onChange={(e) => f.setStrategy(e.target.value)}>
                    <option value="">No setup</option>
                    {f.strategies.filter((s) => s.name.trim()).map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
                    {trade.strategy && trade.strategy !== "Custom" && !f.strategies.some((s) => s.name === trade.strategy) && (
                      <option value={trade.strategy}>{trade.strategy}</option>
                    )}
                    <option value="Custom">Other…</option>
                  </Select>
                </Field>
                {trade.strategy === "Custom" && (
                  <Field label="Setup name" required error={errors.strategyCustom}>
                    <Input name="strategyCustom" value={trade.strategyCustom} onChange={onChange} />
                  </Field>
                )}
              </div>
              {f.checklistNote && <p className="ec-tform__from-list">{f.checklistNote}</p>}
              <SetupChecklist rules={f.setupRules} onToggle={f.rules.toggle} onUpdateLabel={f.rules.setLabel} onAdd={f.rules.add} onClear={f.rules.clear} />
              <Field label="Entry trigger" error={errors.setup}>
                <Input name="setup" value={trade.setup} onChange={onChange} placeholder={indian ? "Breakout above 26200" : "Breakout above 1.0950"} />
              </Field>
            </Section>

            {/* ── Review ── */}
            <Section {...SECTIONS[2]} open={isOpen("review")} onToggle={toggleSection} errorCount={errorCounts.review}>
              <Field label="Did you follow your plan?" hint="Counts towards your discipline, win or lose">
                <ChipGroup label="Did you follow your plan?" className="ec-tform__plan">
                  <Chip pressed={trade.followedPlan === "yes"} onClick={() => f.setField("followedPlan", trade.followedPlan === "yes" ? "" : "yes")}>Yes</Chip>
                  <Chip tone="warning" pressed={trade.followedPlan === "no"} onClick={() => f.setField("followedPlan", trade.followedPlan === "no" ? "" : "no")}>No</Chip>
                </ChipGroup>
              </Field>
              <Field label="How did you feel?" required={!editing} error={errors.mood}>
                <ChipGroup label="How did you feel?" data-field="mood" className="ec-tform__moods">
                  {MOODS.map((m) => (
                    <Chip key={m.value} emoji={m.emoji} pressed={Number(trade.mood) === m.value} onClick={() => f.setField("mood", Number(trade.mood) === m.value ? null : m.value)}>
                      {m.label}
                    </Chip>
                  ))}
                </ChipGroup>
              </Field>
              <Field label="Confidence" required={!editing} error={errors.confidence}>
                <Select name="confidence" value={trade.confidence} onChange={onChange}>
                  <option value="">Pick one…</option>
                  {CONFIDENCE.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </Select>
              </Field>
              <Field label="Emotions" required={!editing} error={errors.emotionalTags} hint="Pick all that fit">
                <ChipGroup label="Emotions" data-field="emotionalTags">
                  {EMOTIONS.map((e) => (
                    <Chip key={e.tag} emoji={e.emoji} pressed={trade.emotionalTags?.includes(e.tag)} onClick={() => f.toggleEmotion(e.tag)}>
                      {e.tag}
                    </Chip>
                  ))}
                </ChipGroup>
              </Field>
              <div className="ec-tform__grid">
                <Field label="Why you entered" error={errors.entryBasis}>
                  <Select name="entryBasis" value={trade.entryBasis} onChange={onChange}>
                    {editing && <option value="">Not set</option>}
                    {ENTRY_BASIS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
                  </Select>
                </Field>
                <Field label="Mistake" error={errors.mistakeTag}>
                  <Select name="mistakeTag" value={trade.mistakeTag} onChange={onChange}>
                    <option value="">None</option>
                    {mistakeOptions({ market, instrumentType }).map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                    {trade.mistakeTag && !mistakeOptions({ market, instrumentType }).some((m) => m.value === trade.mistakeTag) && (
                      <option value={trade.mistakeTag}>{trade.mistakeTag}</option>
                    )}
                  </Select>
                </Field>
              </div>
              {trade.entryBasis === "Custom" && (
                <Field label="What made you enter?" error={errors.entryBasisCustom}>
                  <Input name="entryBasisCustom" value={trade.entryBasisCustom} onChange={onChange} placeholder="News spike, a tip, boredom…" />
                </Field>
              )}
              <div className="ec-tform__grid">
                <Field label="Would you take it again?">
                  <ChipGroup label="Would you take it again?">
                    {["Yes", "No"].map((o) => (
                      <Chip key={o} pressed={trade.wouldRetake === o} onClick={() => f.setField("wouldRetake", trade.wouldRetake === o ? "" : o)}>{o}</Chip>
                    ))}
                  </ChipGroup>
                </Field>
                <Field label="How well did you execute?">
                  <ChipGroup label="How well did you execute?">
                    {QUALITY.map((q) => (
                      <Chip key={q.value} tone={q.tone} title={q.hint} pressed={trade.tradeQuality === q.value} onClick={() => f.setField("tradeQuality", trade.tradeQuality === q.value ? "" : q.value)}>
                        {q.value}
                      </Chip>
                    ))}
                  </ChipGroup>
                </Field>
              </div>
              <Field label="Lesson" error={errors.lesson}>
                <Input name="lesson" value={trade.lesson} onChange={onChange} placeholder="Never add to a losing position" />
              </Field>
              <Field label="Notes" error={errors.notes} hint={`${(trade.notes || "").length}/2000`}>
                <Textarea name="notes" value={trade.notes} onChange={onChange} rows={3} maxLength={2000} />
              </Field>

              <Field label="Screenshot">
                <div className="ec-tform__shot">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; f.uploadScreenshot(file); }}
                  />
                  {f.screenshotPreview && <img src={f.screenshotPreview} alt="Trade screenshot" className="ec-tform__shot-img" />}
                  <Button variant="secondary" icon={<Camera size={16} />} loading={f.uploadingScreenshot} onClick={() => fileRef.current?.click()} disabled={busy}>
                    {f.screenshotPreview ? "Replace screenshot" : "Add screenshot"}
                  </Button>
                </div>
              </Field>
              <Field label="More images">
                <TradeEvidenceSection
                  ref={evidenceRef}
                  value={trade.tradeImages || []}
                  onChange={(imgs) => f.setTrade((p) => ({ ...p, tradeImages: imgs }))}
                  disabled={busy}
                  accentColor="var(--ec-accent)"
                  compact
                />
              </Field>
            </Section>

            {Object.keys(errors).length > 0 && (
              <p className="ec-tform__summary-line" role="alert">
                {Object.keys(errors).length === 1 ? "1 field needs a look." : `${Object.keys(errors).length} fields need a look.`} They&apos;re marked above.
              </p>
            )}

            <div className="ec-edit__actions ec-tform__actions">
              {editing && <Button variant="secondary" onClick={onCancel} disabled={f.saving}>Cancel</Button>}
              <Button type="submit" loading={f.saving} disabled={busy} block={!editing}>
                {editing ? "Save changes" : "Save trade"}
              </Button>
            </div>
          </form>
        )}
      </main>

      {!editing && (
        <>
          <TradeLimitDialog open={Boolean(f.limitBlock)} quota={f.limitBlock?.quota} requested={f.limitBlock?.requested} onClose={f.dismissLimitBlock} />
          <LastFreeTradeSheet open={Boolean(f.lastFreeTradeSheet)} quota={f.lastFreeTradeSheet?.quota} onClose={f.closeLastFreeTradeSheet} />
          <LoggedSheet trade={f.logged} onViewTrade={f.viewLogged} onDone={f.doneLogged} />
        </>
      )}
    </div>
  );
}
