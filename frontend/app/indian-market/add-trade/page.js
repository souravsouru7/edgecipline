"use client";

import RiskLimitsPrompt from "@/features/settings/components/RiskLimitsPrompt";

import { useState, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Camera } from "lucide-react";
import { createTrade } from "@/services/tradeApi";
import TradeLimitDialog from "@/features/trade/components/TradeLimitDialog";
import LastFreeTradeSheet from "@/features/trade/components/LastFreeTradeSheet";
import TradeQuotaPill from "@/features/trade/components/TradeQuotaPill";
import { isTradeLimitError, tradeLimitQuota, tradeLimitRequested } from "@/features/trade/lib/tradeLimit";
import { applyQuotaFromResponse } from "@/features/trade/hooks/useTradeQuota";
import { MARKETS } from "@/context/MarketContext";
import { markOnboardingStep } from "@/services/api";
import PageHeader from "@/features/shared/components/PageHeader";
import { fetchSetups } from "@/services/setupApi";
import { uploadTradeScreenshot } from "@/services/uploadApi";
import { readPickedImage } from "@/utils/imageUpload";
import { useUserProfile } from "@/features/auth/hooks/useUserProfile";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import { useToast } from "@/features/shared/components/ui/Toast";
import { invalidateTradeDependentQueries } from "@/utils/queryInvalidation";
import { announceJournalSaved } from "@/features/mind-progress/rewardBus";
import TradeEvidenceSection from "@/features/trade/components/TradeEvidenceSection";
import { Spinner } from "@/features/shared";
import { UNDERLYINGS, LOT_SIZES } from "@/features/trade/hooks/useAddTrade";
import { getTodayInputValue } from "@/features/trade/lib/dateInput";
import { sanitizeNumericField, blockInvalidNumberKeys, parseNumericField } from "@/features/trade/lib/numericInput";
import { focusTradeField, riskRewardPayload, validateTradeRules } from "@/features/trade/lib/tradeValidation";
import { deriveIndianProfit, indianNetProfit } from "@/features/trade/lib/tradeProfit";
import {
  appendSetupRule,
  clearSetupRules as clearSetupRulesFollowed,
  setSetupRuleLabel,
  toggleSetupRule as toggleSetupRuleFollowed,
} from "@/features/trade/lib/setupRules";

const theme = {
  bull: "var(--lg-green, #0D9E6E)",
  bear: "var(--lg-red, #D63B3B)",
  primary: "var(--lg-green, #0D9E6E)",
  secondary: "var(--lg-ink, #0F1923)",
  muted: "var(--lg-muted, #94A3B8)",
  border: "var(--lg-line, #E2E8F0)",
  bg: "var(--lg-soft, #F0EEE9)",
  card: "var(--lg-card, #FFFFFF)"
};


function IndianOptionsAddTradeContent() {
  const router = useRouter();
  const queryClient = useQueryClient();
  useRequireAuth();
  const { addToast } = useToast();
  const searchParams = useSearchParams();
  const submitLockRef = useRef(false);
  const onboardingMode = searchParams?.get("onboarding") === "1";
  const { accountCreatedDate } = useUserProfile();
  const [tradeSubType, setTradeSubType] = useState(
    searchParams?.get("type") === "EQUITY" ? "EQUITY" : "OPTION"
  );
  const [trade, setTrade] = useState({
    underlying: "NIFTY",
    underlyingOther: "",
    strikePrice: "",
    optionType: "CE",
    type: "BUY",
    quantity: "",
    profit: "",
    entryPrice: "",
    exitPrice: "",
    stopLoss: "",
    takeProfit: "",
    tradeType: "INTRADAY",
    strategy: "",
    strategyCustom: "",
    tradeDate: getTodayInputValue(),
    expiryDate: "",
    riskRewardRatio: "",
    riskRewardCustom: "",
    entryBasis: "Plan",
    entryBasisCustom: "",
    notes: "",
    setup: "",
    mistakeTag: "",
    lesson: "",
    brokerage: "",
    sttTaxes: "",
    mood: null,
    confidence: "",
    emotionalTags: [],
    wouldRetake: "",
    tradeQuality: "",
    tradeImages: [],
    stockSymbol: "",
    exchange: "NSE",
    sharesQty: "",
    sector: "",
    screenshot: "",
  });
  const [screenshotPreview, setScreenshotPreview] = useState(null);
  const [uploadingScreenshot, setUploadingScreenshot] = useState(false);
  const fileInputRef = useRef(null);
  const [loading, setLoading] = useState(false);
  // Non-null while a save is blocked by the free-tier allowance.
  const [limitBlock, setLimitBlock] = useState(null);
  // Post-save "you've used your free trades" sheet; navigation waits for it.
  const [lastFreeTradeSheet, setLastFreeTradeSheet] = useState(null);

  const goAfterSave = () => {
    if (onboardingMode) {
      router.push("/indian-market/trades?onboarding=1");
    } else {
      router.push("/indian-market/dashboard");
    }
  };
  const evidenceRef = useRef(null);
  const [committingEvidence, setCommittingEvidence] = useState(false);
  const isEquity = tradeSubType === "EQUITY";
  const [strategies, setStrategies] = useState([]);
  const [setupsLoading, setSetupsLoading] = useState(false);
  const [setupRules, setSetupRules] = useState([]);


  // Load saved trading setups for Indian market
  useEffect(() => {
    let cancelled = false;
    const loadSetups = async () => {
      try {
        setSetupsLoading(true);
        const serverStrategies = await fetchSetups(MARKETS.INDIAN_MARKET);
        if (cancelled) return;
        if (Array.isArray(serverStrategies) && serverStrategies.length) {
          const mapped = serverStrategies.map((s, sIdx) => ({
            id: sIdx + 1,
            name: s.name || "",
            rules: Array.isArray(s.rules)
              ? s.rules.map((r, rIdx) => ({
                  id: rIdx + 1,
                  label: r.label || "",
                  followed: false,
                }))
              : [],
          }));
          setStrategies(mapped);
        } else {
          setStrategies([]);
        }
      } catch (e) {
        console.error("Failed to load setups", e);
        setStrategies([]);
      } finally {
        if (!cancelled) setSetupsLoading(false);
      }
    };
    loadSetups();
    return () => {
      cancelled = true;
    };
  }, []);

  // The server calculates P&L from these fields (gross: price move × units),
  // so the form shows that same number as the trader types.
  const PNL_INPUTS = ["type", "entryPrice", "exitPrice", "quantity", "sharesQty", "underlying"];
  const handleChange = (e) => {
    const { name, value } = e.target;
    const nextValue = sanitizeNumericField(name, value);
    setTrade((prev) => {
      const next = { ...prev, [name]: nextValue };
      if (PNL_INPUTS.includes(name)) {
        const calculated = deriveIndianProfit({
          ...next,
          instrumentType: isEquity ? "EQUITY" : "OPTION",
          lotSize: LOT_SIZES[next.underlying] || 1,
        });
        next.profit = calculated == null ? "" : String(calculated);
      }
      return next;
    });
  };

  // Single primary screenshot — same upload flow as app/add-trade/page.js's
  // Screenshot dropzone, kept separate from the multi-image Trade Evidence
  // section below.
  const handleScreenshotChange = async (pickedFile) => {
    if (!pickedFile) return;
    // Android can hand back an unreadable cloud-photo reference; read the
    // bytes now so we show a clear message instead of a fake network error.
    let file;
    try {
      file = await readPickedImage(pickedFile);
    } catch (err) {
      addToast(err.message, "error");
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => setScreenshotPreview(reader.result);
    reader.readAsDataURL(file);

    setUploadingScreenshot(true);
    addToast("Uploading screenshot...", "loading");

    try {
      const data = await uploadTradeScreenshot(file);
      setTrade(prev => ({ ...prev, screenshot: data.screenshotUrl || data.imageUrl || data.url }));
      addToast("Screenshot uploaded!", "success");
    } catch (err) {
      console.error("Upload error:", err);
      addToast("Failed to upload screenshot. Limits or network error.", "error");
    } finally {
      setUploadingScreenshot(false);
    }
  };

  const handleStrategyChange = (e) => {
    const value = e.target.value;
    setTrade(prev => ({ ...prev, strategy: value }));
    const selected = strategies.find(s => s.name === value);
    if (selected && Array.isArray(selected.rules) && selected.rules.length) {
      setSetupRules(selected.rules.map((r, idx) => ({ id: r.id ?? idx + 1, label: r.label || "", followed: false })));
    } else {
      setSetupRules([]);
    }
  };

  const toggleSetupRule = (id) => setSetupRules(prev => toggleSetupRuleFollowed(prev, id));
  const updateSetupRuleLabel = (id, value) => setSetupRules(prev => setSetupRuleLabel(prev, id, value));
  const addSetupRule = () => setSetupRules(prev => appendSetupRule(prev));
  const clearSetupRules = () => setSetupRules(prev => clearSetupRulesFollowed(prev));

  const getUnderlyingLabel = () => trade.underlying === "Other" ? trade.underlyingOther : trade.underlying;
  const getLotSize = () => LOT_SIZES[trade.underlying] || 1;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitLockRef.current || loading || uploadingScreenshot) {
      return;
    }
    const showValidation = (message) => {
      addToast(message, "info");
    };

    if (isEquity) {
      if (!trade.stockSymbol?.trim()) {
        showValidation("Enter stock symbol (e.g. RELIANCE).");
        return;
      }
      const sq = String(trade.sharesQty).trim();
      if (!sq || isNaN(parseFloat(sq)) || parseFloat(sq) <= 0) {
        showValidation("Enter shares quantity.");
        return;
      }
    } else {
      const underlyingLabel = getUnderlyingLabel();
      if (!underlyingLabel?.trim()) {
        showValidation("Select or enter underlying (e.g. NIFTY).");
        return;
      }
      const strike = trade.strikePrice?.trim();
      if (!strike || isNaN(parseFloat(strike))) {
        showValidation("Enter strike price.");
        return;
      }
      const qty = trade.quantity?.trim();
      if (!qty || isNaN(parseFloat(qty)) || parseFloat(qty) <= 0) {
        showValidation("Enter quantity (lots).");
        return;
      }
    }

    if (!isEquity && !trade.expiryDate) {
      showValidation("Select the option's expiry date.");
      focusTradeField("expiryDate");
      return;
    }
    const pnl = String(trade.profit).trim();
    if (pnl === "" || parseNumericField(pnl) === undefined) {
      showValidation("Fill in entry, exit and quantity to calculate P&L.");
      focusTradeField("entryPrice");
      return;
    }
    const ep = String(trade.entryPrice).trim();
    if (!ep || isNaN(parseFloat(ep)) || parseFloat(ep) <= 0) {
      showValidation(isEquity ? "Enter avg buy price." : "Enter entry premium.");
      return;
    }
    const xp = String(trade.exitPrice).trim();
    if (!xp || isNaN(parseFloat(xp)) || parseFloat(xp) <= 0) {
      showValidation(isEquity ? "Enter avg sell price." : "Enter exit premium.");
      return;
    }
    if (!trade.tradeDate) {
      showValidation("Select trade date.");
      return;
    }
    if (accountCreatedDate && trade.tradeDate < accountCreatedDate) {
      showValidation(`Trade date cannot be before your account creation date (${accountCreatedDate}).`);
      return;
    }
    if (trade.tradeDate > getTodayInputValue()) {
      showValidation("Trade date cannot be in the future.");
      return;
    }
    if (!trade.riskRewardRatio) {
      showValidation("Select planned risk : reward ratio.");
      return;
    }
    if (trade.riskRewardRatio === "custom" && !trade.riskRewardCustom?.trim()) {
      showValidation("Enter your custom risk : reward ratio.");
      focusTradeField("riskRewardCustom");
      return;
    }
    if (!trade.mood) {
      showValidation("Select how you're feeling.");
      return;
    }
    if (!trade.confidence) {
      showValidation("Select your confidence level.");
      return;
    }
    if (!trade.emotionalTags || trade.emotionalTags.length === 0) {
      showValidation("Select at least one emotional tag.");
      return;
    }

    // Rules shared by every trade form (R:R format, take-profit side, custom
    // entry basis, expiry vs trade date, number sanity).
    const ruleProblem = validateTradeRules(trade, {
      market: "Indian_Market",
      instrumentType: isEquity ? "EQUITY" : "OPTION",
    });
    if (ruleProblem) {
      showValidation(ruleProblem.message);
      focusTradeField(ruleProblem.field);
      return;
    }

    const sharedFields = {
      type: trade.type,
      profit: parseFloat(pnl),
      entryPrice: trade.entryPrice ? parseFloat(trade.entryPrice) : undefined,
      exitPrice: trade.exitPrice ? parseFloat(trade.exitPrice) : undefined,
      stopLoss: trade.stopLoss ? parseFloat(trade.stopLoss) : undefined,
      takeProfit: trade.takeProfit ? parseFloat(trade.takeProfit) : undefined,
      tradeType: trade.tradeType || "INTRADAY",
      strategy: trade.strategy === "Custom" ? (trade.strategyCustom?.trim() || "Custom") : (trade.strategy || undefined),
      tradeDate: trade.tradeDate,
      ...riskRewardPayload(trade.riskRewardRatio, trade.riskRewardCustom),
      entryBasis: trade.entryBasis || "Plan",
      entryBasisCustom: trade.entryBasis === "Custom" ? trade.entryBasisCustom : "",
      notes: trade.notes || undefined,
      setup: trade.setup || undefined,
      mistakeTag: trade.mistakeTag || undefined,
      lesson: trade.lesson || undefined,
      brokerage: trade.brokerage ? parseFloat(trade.brokerage) : undefined,
      sttTaxes: trade.sttTaxes ? parseFloat(trade.sttTaxes) : undefined,
      mood: trade.mood ?? undefined,
      confidence: trade.confidence || undefined,
      emotionalTags: Array.isArray(trade.emotionalTags) ? trade.emotionalTags : undefined,
      wouldRetake: trade.wouldRetake || undefined,
      tradeQuality: trade.tradeQuality || undefined,
    };

    let tradeData;
    if (isEquity) {
      const symbol = trade.stockSymbol.trim().toUpperCase();
      tradeData = {
        ...sharedFields,
        pair: symbol,
        stockSymbol: symbol,
        exchange: trade.exchange || "NSE",
        sharesQty: parseFloat(trade.sharesQty),
        sector: trade.sector || undefined,
        instrumentType: "EQUITY",
        segment: "EQUITY",
        tradeType: "INTRADAY"
      };
    } else {
      const underlyingLabel = getUnderlyingLabel();
      const strike = trade.strikePrice.trim();
      const qty = trade.quantity.trim();
      const pair = `${underlyingLabel.trim()} ${strike} ${trade.optionType}`;
      tradeData = {
        ...sharedFields,
        pair,
        underlying: underlyingLabel.trim(),
        strikePrice: parseFloat(strike),
        optionType: trade.optionType,
        segment: "F&O",
        instrumentType: "OPTION",
        quantity: parseFloat(qty),
        lotSize: getLotSize(),
        expiryDate: trade.expiryDate || undefined
      };
    }

    const activeRules = setupRules.filter(r => r.label && r.label.trim().length > 0);
    const followedCount = activeRules.filter(r => r.followed).length;
    const setupScore = activeRules.length > 0 ? Math.round((followedCount / activeRules.length) * 100) : null;
    tradeData.setupRules = activeRules.map(({ label, followed }) => ({ label: label.trim(), followed }));
    tradeData.setupScore = setupScore;

    // Upload pending evidence images (compresses each, then batches). The
    // returned array overrides trade.tradeImages in the create payload to
    // bypass setState's async closure timing.
    let finalImages = trade.tradeImages || [];
    if (evidenceRef.current?.hasPending()) {
      setCommittingEvidence(true);
      try {
        finalImages = await evidenceRef.current.commitPending();
      } catch {
        setCommittingEvidence(false);
        return;
      }
      setCommittingEvidence(false);
    }
    tradeData.tradeImages = finalImages;
    tradeData.screenshot = trade.screenshot || "";

    submitLockRef.current = true;
    setLoading(true);
    try {
      const result = await createTrade(tradeData, MARKETS.INDIAN_MARKET);
      if (result?._id) {
        invalidateTradeDependentQueries(queryClient);
        const quota = applyQuotaFromResponse(queryClient, MARKETS.INDIAN_MARKET, result);
        addToast("Trade saved to your trade log!", "success");
        announceJournalSaved("trade");
        markOnboardingStep("tradeAdded", true).catch(() => {});
        if (result.showLastFreeTradeSheet && quota) {
          setLastFreeTradeSheet({ quota });
        } else {
          goAfterSave();
        }
      } else {
        throw new Error(result?.message || "Failed to save");
      }
    } catch (err) {
      // The free-tier block gets a dialog, not a toast: a toast disappears and
      // the user just re-submits the same trade into the same wall.
      if (isTradeLimitError(err)) {
        setLimitBlock({ quota: tradeLimitQuota(err), requested: tradeLimitRequested(err) });
      } else {
        addToast(err.message || "Failed to save trade.", "error");
      }
    } finally {
      submitLockRef.current = false;
      setLoading(false);
    }
  };

  return (
    <div className="ec-app ec-home">
      <PageHeader themed showMarketSwitcher={false} title="Log trade" />

      <TradeLimitDialog
        open={Boolean(limitBlock)}
        quota={limitBlock?.quota}
        requested={limitBlock?.requested}
        onClose={() => setLimitBlock(null)}
      />

      <LastFreeTradeSheet
        open={Boolean(lastFreeTradeSheet)}
        quota={lastFreeTradeSheet?.quota}
        onClose={() => {
          setLastFreeTradeSheet(null);
          goAfterSave();
        }}
      />

      <main className="ec-page ec-log">
        <RiskLimitsPrompt market="Indian_Market" disabled={onboardingMode} />
        <div className="ec-log__head">
          <h1 className="ec-log__title">Log {isEquity ? "a stock trade" : "an options trade"}</h1>
          <p className="ec-log__sub">Indian market · {isEquity ? "NSE / BSE equity intraday" : "NSE / BSE F&O"}</p>
        </div>
        <div style={{ marginBottom: 24 }}>
          <TradeQuotaPill marketType={MARKETS.INDIAN_MARKET} />
        </div>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 24 }}>

          {/* Instrument type toggle */}
          <div style={{ display: "flex", gap: 0, borderRadius: 8, overflow: "hidden", border: "1.5px solid var(--lg-line, #E2E8F0)" }}>
            {[{ v: "OPTION", label: "Options" }, { v: "EQUITY", label: "Intraday Stocks" }].map(({ v, label }) => (
              <button
                key={v}
                type="button"
                onClick={() => setTradeSubType(v)}
                style={{
                  flex: 1,
                  padding: "11px 0",
                  border: "none",
                  background: tradeSubType === v ? theme.primary : "var(--lg-card, #FFFFFF)",
                  color: tradeSubType === v ? "var(--lg-card, #FFFFFF)" : theme.muted,
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                  transition: "all 0.15s",
                  fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)",
                  letterSpacing: "0.04em"
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {isEquity ? (
              <>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Stock Symbol</label>
                  <input name="stockSymbol" placeholder="e.g. RELIANCE, TCS, HDFC" value={trade.stockSymbol} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14, textTransform: "uppercase" }} />
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
                  <div>
                    <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Exchange</label>
                    <select name="exchange" value={trade.exchange} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}>
                      <option value="NSE">NSE</option>
                      <option value="BSE">BSE</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>BUY / SELL</label>
                    <select name="type" value={trade.type} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}>
                      <option value="BUY">BUY</option>
                      <option value="SELL">SELL</option>
                    </select>
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
                  <div>
                    <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Shares Qty</label>
                    <input name="sharesQty" type="number" min="1" placeholder="e.g. 100" value={trade.sharesQty} onChange={handleChange} onKeyDown={blockInvalidNumberKeys} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
                  </div>
                  <div>
                    <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Sector</label>
                    <select name="sector" value={trade.sector} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}>
                      <option value="">Auto-detect</option>
                      <option value="IT">IT</option>
                      <option value="Banking">Banking</option>
                      <option value="Pharma">Pharma</option>
                      <option value="Auto">Auto</option>
                      <option value="FMCG">FMCG</option>
                      <option value="Metal">Metal</option>
                      <option value="Energy">Energy</option>
                      <option value="Infra">Infra</option>
                      <option value="Telecom">Telecom</option>
                      <option value="Realty">Realty</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Underlying</label>
                  <select name="underlying" value={trade.underlying} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}>
                    {UNDERLYINGS.map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
                {trade.underlying === "Other" && (
                  <div>
                    <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Symbol</label>
                    <input name="underlyingOther" placeholder="e.g. RELIANCE" value={trade.underlyingOther} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
                  </div>
                )}
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Strike (₹)</label>
                  <input name="strikePrice" type="number" min="1" step="1" placeholder="e.g. 26100" value={trade.strikePrice} onChange={handleChange} onKeyDown={blockInvalidNumberKeys} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
                  <div>
                    <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>CE / PE</label>
                    <select name="optionType" value={trade.optionType} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}>
                      <option value="CE">CE</option>
                      <option value="PE">PE</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>BUY / SELL</label>
                    <select name="type" value={trade.type} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}>
                      <option value="BUY">BUY</option>
                      <option value="SELL">SELL</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Qty (lots)</label>
                  <input name="quantity" type="number" min="1" placeholder="e.g. 3" value={trade.quantity} onChange={handleChange} onKeyDown={blockInvalidNumberKeys} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
                </div>
              </>
            )}

            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Gross P&amp;L (₹) · calculated</label>
              <input
                name="profit" type="number" placeholder="Fills in from entry, exit and quantity"
                readOnly aria-readonly="true" title="Calculated from side, entry, exit and quantity (× lot size)"
                value={trade.profit} onChange={handleChange} onKeyDown={blockInvalidNumberKeys}
                style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14, fontWeight: 600 }}
              />
              {(() => {
                const net = indianNetProfit({ ...trade, instrumentType: isEquity ? "EQUITY" : "OPTION", lotSize: getLotSize() });
                const hasCharges = parseNumericField(trade.brokerage) > 0 || parseNumericField(trade.sttTaxes) > 0;
                return net != null && hasCharges ? (
                  <div style={{ fontSize: 11, color: theme.muted, marginTop: 4 }}>After brokerage + STT: ₹{net.toLocaleString("en-IN")}</div>
                ) : null;
              })()}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>{isEquity ? "Avg buy price (₹)" : "Entry premium (₹)"}</label>
                <input name="entryPrice" type="number" step="0.01" placeholder={isEquity ? "e.g. 2450.50" : "e.g. 85.50"} value={trade.entryPrice} onChange={handleChange} onKeyDown={blockInvalidNumberKeys} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>{isEquity ? "Avg sell price (₹)" : "Exit premium (₹)"}</label>
                <input name="exitPrice" type="number" step="0.01" placeholder={isEquity ? "e.g. 2510" : "e.g. 120"} value={trade.exitPrice} onChange={handleChange} onKeyDown={blockInvalidNumberKeys} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Stop Loss</label>
                <input name="stopLoss" type="number" step="0.01" value={trade.stopLoss} onChange={handleChange} onKeyDown={blockInvalidNumberKeys} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Take Profit</label>
                <input name="takeProfit" type="number" step="0.01" value={trade.takeProfit} onChange={handleChange} onKeyDown={blockInvalidNumberKeys} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
              </div>
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Trade type</label>
              <select name="tradeType" value={trade.tradeType} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}>
                <option value="INTRADAY">Intraday</option>
                <option value="DELIVERY">Delivery</option>
                <option value="SWING">Swing</option>
              </select>
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Trade Date <span style={{ color: "var(--lg-red, #D63B3B)" }}>*</span></label>
              <input name="tradeDate" type="date" value={trade.tradeDate} onChange={handleChange} required min={accountCreatedDate || undefined} max={getTodayInputValue()} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
              {accountCreatedDate && (
                <div style={{ fontSize: "var(--fs-2xs)", color: theme.muted, marginTop: 5, fontFamily: "var(--lg-mono, 'JetBrains Mono', monospace)" }}>
                  Earliest allowed: {accountCreatedDate} (account creation date)
                </div>
              )}
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>
                Trading Setup{setupsLoading ? " (loading...)" : ""}
              </label>
              <select
                name="strategy"
                value={trade.strategy}
                onChange={handleStrategyChange}
                style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}
              >
                <option value="">Select setup...</option>
                {strategies
                  .filter(s => s.name && s.name.trim().length > 0)
                  .map(s => (
                    <option key={s.id} value={s.name}>{s.name}</option>
                  ))}
                <option value="Custom">Custom</option>
              </select>
              {trade.strategy === "Custom" && (
                <input
                  name="strategyCustom"
                  placeholder="Enter trading setup name"
                  value={trade.strategyCustom}
                  onChange={handleChange}
                  style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14, marginTop: 8 }}
                />
              )}
            </div>

            {/* Setup checklist */}
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8, gap: 10 }}>
                <div>
                  <div style={{ fontSize: "var(--fs-2xs)", letterSpacing: "0.12em", color: theme.muted, fontFamily: "var(--lg-mono, 'JetBrains Mono', monospace)", fontWeight: 800 }}>
                    SETUP CHECKLIST
                  </div>
                  <div style={{ fontSize: 12, color: theme.muted, marginTop: 4 }}>
                    Tick the rules you followed for this setup.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearSetupRules}
                  style={{ padding: "8px 10px", borderRadius: 999, border: `1px solid ${theme.border}`, background: "var(--lg-soft, #F8FAFC)", cursor: "pointer", fontSize: 11, fontWeight: 700, color: theme.muted }}
                >
                  CLEAR
                </button>
              </div>

              {setupRules.length === 0 ? (
                <div style={{ fontSize: 12, color: theme.muted }}>
                  Select a setup above to load its checklist, or add your own rules.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {setupRules.map(rule => (
                    <div key={rule.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 12, border: `1px solid ${theme.border}`, background: theme.card }}>
                      <button
                        type="button"
                        onClick={() => toggleSetupRule(rule.id)}
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: 6,
                          border: rule.followed ? `1.5px solid ${theme.bull}` : "1.5px solid var(--lg-line-strong, #CBD5E1)",
                          background: rule.followed ? `linear-gradient(135deg, ${theme.bull}, #22C78E)` : "var(--lg-card, #FFFFFF)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                          flexShrink: 0,
                        }}
                        aria-label="Toggle rule followed"
                      >
                        {rule.followed && (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2.8">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        )}
                      </button>
                      <input
                        value={rule.label}
                        onChange={e => updateSetupRuleLabel(rule.id, e.target.value)}
                        placeholder="Add setup rule..."
                        style={{ flex: 1, border: "none", outline: "none", background: "transparent", fontSize: 14 }}
                      />
                    </div>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={addSetupRule}
                style={{ marginTop: 10, background: "transparent", border: "none", color: theme.bull, fontWeight: 800, cursor: "pointer" }}
              >
                + ADD RULE
              </button>
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Setup / Pattern</label>
              <input name="setup" placeholder="e.g. Breakout above 26200" value={trade.setup} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
            </div>

            {!isEquity && (
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Expiry date</label>
                <input name="expiryDate" type="date" required min={trade.tradeDate || undefined} value={trade.expiryDate} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
              </div>
            )}

            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Planned Risk : Reward <span style={{ color: "var(--lg-red, #D63B3B)" }}>*</span></label>
              <select
                name="riskRewardRatio"
                value={trade.riskRewardRatio}
                onChange={handleChange}
                style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}
              >
                <option value="">Select...</option>
                <option value="1:1">1 : 1</option>
                <option value="1:1.5">1 : 1.5</option>
                <option value="1:2">1 : 2</option>
                <option value="1:3">1 : 3</option>
                <option value="1:4">1 : 4</option>
                <option value="1:5">1 : 5</option>
                <option value="custom">Custom</option>
              </select>
              {trade.riskRewardRatio === "custom" && (
                <input
                  name="riskRewardCustom"
                  placeholder="e.g. 1:2.5"
                  value={trade.riskRewardCustom}
                  onChange={handleChange}
                  style={{ marginTop: 8, width: "100%", padding: "10px 12px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 13 }}
                />
              )}
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Entry Basis</label>
              <select
                name="entryBasis"
                value={trade.entryBasis}
                onChange={handleChange}
                style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}
              >
                <option value="Plan">Rule Based / Plan</option>
                <option value="Emotion">Emotional</option>
                <option value="Impulsive">Impulsive</option>
                <option value="Custom">Custom Basis</option>
              </select>
              {trade.entryBasis === "Custom" && (
                <input
                  name="entryBasisCustom"
                  placeholder="e.g. News-driven scalp, FOMO, etc."
                  value={trade.entryBasisCustom}
                  onChange={handleChange}
                  style={{ marginTop: 8, width: "100%", padding: "10px 12px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 13 }}
                />
              )}
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Mistake (if any)</label>
              <select name="mistakeTag" value={trade.mistakeTag} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}>
                <option value="">None</option>
                <option value="Overtraded">Overtraded</option>
                <option value="Held too long">Held too long</option>
                <option value="Exited early">Exited early</option>
                {isEquity ? (
                  <option value="Wrong stock">Wrong stock</option>
                ) : (
                  <option value="Wrong strike">Wrong strike</option>
                )}
                <option value="Revenge trade">Revenge trade</option>
                <option value="No stop">No stop</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Lesson (one line)</label>
              <input name="lesson" placeholder="e.g. Never add to a losing position" value={trade.lesson} onChange={handleChange} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Notes</label>
              <textarea name="notes" placeholder="Setup, context, emotions..." value={trade.notes} onChange={handleChange} rows={3} maxLength={2000} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14, resize: "vertical" }} />
              <div style={{ fontSize: "var(--fs-2xs)", color: theme.muted, textAlign: "right", marginTop: 4 }}>{(trade.notes || "").length}/2000</div>
            </div>

            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Screenshot</label>
              <input type="file" ref={fileInputRef} accept="image/*" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; handleScreenshotChange(f); }} style={{ display: "none" }} />
              <div
                onClick={() => !(loading || uploadingScreenshot) && fileInputRef.current.click()}
                style={{ border: `2px dashed ${theme.border}`, borderRadius: 16, padding: 32, textAlign: "center", cursor: (loading || uploadingScreenshot) ? "not-allowed" : "pointer", background: "var(--lg-soft, #fafafa)", transition: "all 0.2s" }}
                onMouseEnter={e => !(loading || uploadingScreenshot) && (e.currentTarget.style.borderColor = theme.primary)}
                onMouseLeave={e => !(loading || uploadingScreenshot) && (e.currentTarget.style.borderColor = theme.border)}
              >
                {screenshotPreview ? (
                  <div style={{ position: "relative" }}>
                    <img src={screenshotPreview} alt="Preview" style={{ maxHeight: 300, width: "100%", objectFit: "contain", margin: "0 auto", borderRadius: 12 }} />
                    {uploadingScreenshot && (
                      <div style={{ position: "absolute", inset: 0, background: "rgba(255,255,255,0.7)", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 12 }}>
                        <Spinner size="40px" color={theme.primary} />
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
                    <div style={{ width: 56, height: 56, borderRadius: "50%", background: theme.bg, display: "flex", alignItems: "center", justifyContent: "center", color: theme.muted }}>
                      <Camera size={28} />
                    </div>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 800, color: theme.secondary }}>Upload Screenshot</div>
                      <div style={{ fontSize: 11, color: theme.muted, marginTop: 4 }}>Drag &amp; drop or click to browse</div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <TradeEvidenceSection
              ref={evidenceRef}
              value={trade.tradeImages || []}
              onChange={imgs => setTrade(prev => ({ ...prev, tradeImages: imgs }))}
              disabled={loading || committingEvidence}
              accentColor="#0D9E6E"
            />

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>Brokerage (₹)</label>
                <input name="brokerage" type="number" step="0.01" placeholder="0" value={trade.brokerage} onChange={handleChange} onKeyDown={blockInvalidNumberKeys} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 700, color: theme.muted, marginBottom: 6 }}>STT / Taxes (₹)</label>
                <input name="sttTaxes" type="number" step="0.01" placeholder="0" value={trade.sttTaxes} onChange={handleChange} onKeyDown={blockInvalidNumberKeys} style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }} />
              </div>
            </div>

            {/* Psychology Section */}
            <div style={{ background: "var(--lg-card, #FFFFFF)", borderRadius: 12, padding: 20, border: "1px solid var(--lg-line, #E2E8F0)" }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--lg-ink, #0F1923)", marginBottom: 16, display: "flex", alignItems: "center", gap: 8, fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)" }}>
                <span>PSY</span> TRADE PSYCHOLOGY
                <span style={{ fontSize: "var(--fs-2xs)", color: "var(--lg-red, #D63B3B)", fontWeight: 700, fontFamily: "var(--lg-mono, 'JetBrains Mono', monospace)", letterSpacing: "0.08em", background: "#FFF0F0", padding: "2px 6px", borderRadius: 4 }}>REQUIRED</span>
              </div>

              <div style={{ marginBottom: 18 }}>
                <label style={{ display: "block", fontSize: "var(--fs-2xs)", fontWeight: 700, color: theme.muted, marginBottom: 8, fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)", letterSpacing: "0.05em" }}>HOW ARE YOU FEELING? <span style={{ color: "var(--lg-red, #D63B3B)" }}>*</span></label>
                <div style={{ display: "flex", gap: 8 }}>
                  {[
                    { score: "1", val: 1, label: "Stressed" },
                    { score: "2", val: 2, label: "Anxious" },
                    { score: "3", val: 3, label: "Neutral" },
                    { score: "4", val: 4, label: "Good" },
                    { score: "5", val: 5, label: "Peak" }
                  ].map(m => (
                    <button
                      key={m.val}
                      type="button"
                      onClick={() => setTrade(prev => ({ ...prev, mood: prev.mood === m.val ? null : m.val }))}
                      style={{
                        flex: 1,
                        padding: "10px 4px",
                        borderRadius: 10,
                        cursor: "pointer",
                        textAlign: "center",
                        transition: "all 0.2s",
                        border: trade.mood === m.val ? "1.5px solid var(--lg-green, #0D9E6E)" : "1px solid var(--lg-line, #E2E8F0)",
                        background: trade.mood === m.val ? "rgba(13,158,110,0.06)" : "var(--lg-soft, #F8FAFC)",
                        transform: trade.mood === m.val ? "scale(1.04)" : "scale(1)"
                      }}
                    >
                      <div style={{ fontSize: 20, fontWeight: 800 }}>{m.score}</div>
                      <div style={{ fontSize: "var(--fs-2xs)", color: trade.mood === m.val ? "var(--lg-green, #0D9E6E)" : "var(--lg-sub, #64748B)", fontWeight: 700, marginTop: 4, fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)" }}>{m.label}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ marginBottom: 18 }}>
                <label style={{ display: "block", fontSize: "var(--fs-2xs)", fontWeight: 700, color: theme.muted, marginBottom: 6, fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)", letterSpacing: "0.05em" }}>CONFIDENCE LEVEL <span style={{ color: "var(--lg-red, #D63B3B)" }}>*</span></label>
                <select
                  name="confidence"
                  value={trade.confidence}
                  onChange={handleChange}
                  style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: `1px solid ${theme.border}`, background: theme.card, fontSize: 14 }}
                >
                  <option value="">Select confidence...</option>
                  <option value="Low">Low - Unsure about this setup</option>
                  <option value="Medium">Medium - Decent setup</option>
                  <option value="High">High - Strong conviction</option>
                  <option value="Overconfident">Overconfident - Cannot lose</option>
                </select>
              </div>

              <div style={{ marginBottom: 18 }}>
                <label style={{ display: "block", fontSize: "var(--fs-2xs)", fontWeight: 700, color: theme.muted, marginBottom: 8, fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)", letterSpacing: "0.05em" }}>EMOTIONAL TAGS <span style={{ color: "var(--lg-red, #D63B3B)" }}>*</span></label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {["FOMO", "Revenge", "Fear", "Greed", "Calm", "Bored", "Focused", "Frustrated"].map(tag => {
                    const selected = (trade.emotionalTags || []).includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setTrade(prev => ({
                          ...prev,
                          emotionalTags: selected
                            ? (prev.emotionalTags || []).filter(x => x !== tag)
                            : [...(prev.emotionalTags || []), tag]
                        }))}
                        style={{
                          padding: "6px 14px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: "pointer",
                          transition: "all 0.15s",
                          fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)",
                          border: selected ? "1px solid var(--lg-green, #0D9E6E)" : "1px solid var(--lg-line, #E2E8F0)",
                          background: selected ? "rgba(13,158,110,0.08)" : "var(--lg-card, #FFFFFF)",
                          color: selected ? "var(--lg-green, #0D9E6E)" : "var(--lg-sub, #64748B)"
                        }}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "var(--fs-2xs)", fontWeight: 700, color: theme.muted, marginBottom: 8, fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)", letterSpacing: "0.05em" }}>WOULD YOU RETAKE THIS TRADE?</label>
                <div style={{ display: "flex", gap: 10 }}>
                  {["Yes", "No"].map(option => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setTrade(prev => ({ ...prev, wouldRetake: prev.wouldRetake === option ? "" : option }))}
                      style={{
                        flex: 1,
                        padding: "10px",
                        borderRadius: 10,
                        cursor: "pointer",
                        fontSize: 12,
                        fontWeight: 700,
                        transition: "all 0.2s",
                        fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)",
                        border: trade.wouldRetake === option ? `1.5px solid ${option === "Yes" ? "var(--lg-green, #0D9E6E)" : "var(--lg-red, #D63B3B)"}` : "1px solid var(--lg-line, #E2E8F0)",
                        background: trade.wouldRetake === option ? (option === "Yes" ? "rgba(13,158,110,0.06)" : "rgba(214,59,59,0.06)") : "var(--lg-soft, #F8FAFC)",
                        color: trade.wouldRetake === option ? (option === "Yes" ? "var(--lg-green, #0D9E6E)" : "var(--lg-red, #D63B3B)") : "var(--lg-sub, #64748B)"
                      }}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ marginTop: 18 }}>
                <label style={{ display: "block", fontSize: "var(--fs-2xs)", fontWeight: 700, color: theme.muted, marginBottom: 8, fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)", letterSpacing: "0.05em" }}>TRADE QUALITY (EXECUTION)</label>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(100px, 1fr))", gap: 8 }}>
                  {[
                    { val: "Great", color: "var(--lg-green, #0D9E6E)", desc: "Followed the plan" },
                    { val: "Average", color: "var(--lg-gold, #F59E0B)", desc: "Partial execution" },
                    { val: "Poor", color: "var(--lg-red, #D63B3B)", desc: "Broke the rules" },
                  ].map(q => (
                    <button
                      key={q.val}
                      type="button"
                      onClick={() => setTrade(prev => ({ ...prev, tradeQuality: prev.tradeQuality === q.val ? "" : q.val }))}
                      style={{
                        padding: "10px 4px",
                        borderRadius: 10,
                        cursor: "pointer",
                        textAlign: "center",
                        border: trade.tradeQuality === q.val ? `1.5px solid ${q.color}` : "1px solid var(--lg-line, #E2E8F0)",
                        background: trade.tradeQuality === q.val ? `color-mix(in srgb, ${q.color} 8%, transparent)` : "var(--lg-soft, #F8FAFC)",
                        transition: "all 0.2s",
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 800, color: trade.tradeQuality === q.val ? q.color : "var(--lg-ink, #0F1923)", fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)" }}>{q.val}</div>
                      <div style={{ fontSize: "var(--fs-2xs)", color: "var(--lg-muted, #94A3B8)", marginTop: 2, fontFamily: "var(--lg-sans, 'Plus Jakarta Sans', sans-serif)" }}>{q.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <button type="submit" disabled={loading || uploadingScreenshot} style={{
            padding: "14px 24px",
            borderRadius: 12,
            border: "none",
            background: theme.primary,
            color: "var(--lg-on-accent, #fff)",
            fontSize: 15,
            fontWeight: 700,
            cursor: loading ? "not-allowed" : "pointer",
            opacity: loading ? 0.8 : 1
          }}>
            {loading ? "Saving…" : "Save trade"}
          </button>
        </form>
      </main>
    </div>
  );
}

export default function IndianOptionsAddTradePage() {
  return (
    <Suspense>
      <IndianOptionsAddTradeContent />
    </Suspense>
  );
}
