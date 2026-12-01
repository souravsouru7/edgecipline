"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useMarket } from "@/context/MarketContext";
import TradeForm from "@/features/trade/form/TradeForm";

// Full log. The same form serves Forex and Indian (market prop) and Edit.
function AddTradeContent() {
  const { currentMarket } = useMarket();
  const searchParams = useSearchParams();
  return (
    <TradeForm
      key={currentMarket}
      market={currentMarket}
      mode="add"
      initialInstrumentType={searchParams?.get("type") === "EQUITY" ? "EQUITY" : "OPTION"}
      onboardingMode={searchParams?.get("onboarding") === "1"}
    />
  );
}

export default function AddTradePage() {
  return <Suspense><AddTradeContent /></Suspense>;
}
