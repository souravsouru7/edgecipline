"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { MARKETS } from "@/context/MarketContext";
import TradeForm from "@/features/trade/form/TradeForm";

// Full log for the Indian market: options or intraday stocks.
function IndianAddTradeContent() {
  const searchParams = useSearchParams();
  return (
    <TradeForm
      market={MARKETS.INDIAN_MARKET}
      mode="add"
      initialInstrumentType={searchParams?.get("type") === "EQUITY" ? "EQUITY" : "OPTION"}
      onboardingMode={searchParams?.get("onboarding") === "1"}
    />
  );
}

export default function IndianAddTradePage() {
  return <Suspense><IndianAddTradeContent /></Suspense>;
}
