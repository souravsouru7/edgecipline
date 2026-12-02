"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, PenLine, Zap } from "lucide-react";
import { useMarket } from "@/context/MarketContext";
import { marketRoutes } from "@/features/shared/navigation";
import { ResponsiveModal } from "@/features/shared/components/ui";
import { tapLight } from "@/utils/haptics";
import QuickLogSheet from "./QuickLogSheet";
import "./logTradeChooser.css";

// "Log a trade" — one chooser (snap a screenshot, quick log, full log) opened from the
// sidebar, the phone + tab and the dashboard. Mounted once in the root layout.

const LogTradeContext = createContext({ open: () => {} });

export function useLogTrade() {
  return useContext(LogTradeContext);
}

export function LogTradeProvider({ children }) {
  const [isOpen, setIsOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const router = useRouter();
  const { currentMarket } = useMarket();
  const routes = marketRoutes(currentMarket);

  const open = useCallback(() => { tapLight(); setIsOpen(true); }, []);
  const close = useCallback(() => setIsOpen(false), []);
  const value = useMemo(() => ({ open }), [open]);
  const go = (href) => { setIsOpen(false); router.push(href); };

  return (
    <LogTradeContext.Provider value={value}>
      {children}
      <ResponsiveModal open={isOpen} onClose={close} title="Log a trade" width={460}>
        <div className="ec-chooser">
          {/* The main way in: a broker screenshot, read by AI. */}
          <button type="button" className="ec-chooser__opt ec-chooser__opt--primary ec-focusable" onClick={() => go(routes.uploadTrade)}>
            <span className="ec-chooser__icon is-accent"><Camera size={24} aria-hidden="true" /></span>
            <span className="ec-chooser__text">
              <span className="ec-chooser__title">Snap your trade</span>
              <span className="ec-chooser__sub">Upload a broker screenshot. AI fills in the trade for you to check.</span>
            </span>
          </button>
          <div className="ec-chooser__or" aria-hidden="true">or</div>
          <button type="button" className="ec-chooser__opt ec-focusable" onClick={() => { setIsOpen(false); setQuickOpen(true); }}>
            <span className="ec-chooser__icon"><Zap size={20} aria-hidden="true" /></span>
            <span className="ec-chooser__text">
              <span className="ec-chooser__title">Quick log</span>
              <span className="ec-chooser__sub">Five taps: instrument, side, result, feeling, plan.</span>
            </span>
          </button>
          <button type="button" className="ec-chooser__opt ec-focusable" onClick={() => go(routes.addTrade)}>
            <span className="ec-chooser__icon"><PenLine size={20} aria-hidden="true" /></span>
            <span className="ec-chooser__text">
              <span className="ec-chooser__title">Full log</span>
              <span className="ec-chooser__sub">Every field: prices, risk, setup rules and review.</span>
            </span>
          </button>
        </div>
      </ResponsiveModal>
      <QuickLogSheet open={quickOpen} onClose={() => setQuickOpen(false)} market={currentMarket} />
    </LogTradeContext.Provider>
  );
}
