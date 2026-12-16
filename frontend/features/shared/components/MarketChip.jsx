"use client";

import "./marketChip.css";
import { useState } from "react";
import { Check, ChevronDown, DollarSign, IndianRupee } from "lucide-react";
import { MARKETS } from "@/context/MarketContext";
import { MARKET_SWITCH_TIMING } from "@/context/marketTransition";
import { useMarketSwitch } from "@/features/shared/hooks/useMarketSwitch";
import { Button, ResponsiveModal } from "@/features/shared/components/ui";

const OPTIONS = [
  { market: MARKETS.FOREX, short: "Forex", label: "Forex", hint: "Currency pairs, gold, indices", Icon: DollarSign },
  { market: MARKETS.INDIAN_MARKET, short: "India", label: "Indian market", hint: "NSE / BSE stocks, F&O", Icon: IndianRupee },
];

/**
 * Phone header: shows which market you're in, and switches it in one tap.
 * Desktop keeps the segmented MarketSwitcher; this is hidden there.
 * The switch itself is useMarketSwitch, the same flow as MarketSwitcher.
 */
export default function MarketChip() {
  const { selectedMarket, switchMarket } = useMarketSwitch();
  const [open, setOpen] = useState(false);
  const current = OPTIONS.find((o) => o.market === selectedMarket) || OPTIONS[0];
  const CurrentIcon = current.Icon;

  const choose = (market) => {
    if (market === selectedMarket) {
      setOpen(false);
      return;
    }
    switchMarket(market);
    // Let the switch start before the sheet slides away.
    setTimeout(() => setOpen(false), MARKET_SWITCH_TIMING.pill);
  };

  return (
    <>
      <Button
        variant="ghost"
        className="ec-market-chip"
        onClick={() => setOpen(true)}
        aria-label={`Market: ${current.label}. Change market`}
        aria-haspopup="dialog"
      >
        <span className="ec-market-chip__icon" aria-hidden="true"><CurrentIcon size={14} strokeWidth={2.5} /></span>
        <span className="ec-market-chip__label">{current.short}</span>
        <ChevronDown size={14} aria-hidden="true" className="ec-market-chip__chev" />
      </Button>

      <ResponsiveModal open={open} onClose={() => setOpen(false)} title="Market" width={400}>
        <div className="ec-market-list" role="radiogroup" aria-label="Market">
          {OPTIONS.map(({ market, label, hint, Icon }) => {
            const on = market === selectedMarket;
            return (
              <Button
                key={market}
                variant="ghost"
                role="radio"
                aria-checked={on}
                className={`ec-market-option${on ? " is-on" : ""}`}
                onClick={() => choose(market)}
              >
                <span className="ec-market-option__icon" aria-hidden="true"><Icon size={18} /></span>
                <span className="ec-market-option__text">
                  <span className="ec-market-option__label">{label}</span>
                  <span className="ec-market-option__hint">{hint}</span>
                </span>
                {on ? <Check size={18} aria-hidden="true" className="ec-market-option__check" /> : null}
              </Button>
            );
          })}
        </div>
      </ResponsiveModal>
    </>
  );
}
