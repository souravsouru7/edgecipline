"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { MARKETS } from "@/context/MarketContext";
import TradeForm from "@/features/trade/form/TradeForm";

function IndianEditTradeContent() {
  const id = useSearchParams()?.get("id") || undefined;
  return <TradeForm key={id} market={MARKETS.INDIAN_MARKET} mode="edit" tradeId={id} />;
}

export default function IndianEditTradePage() {
  return <Suspense fallback={null}><IndianEditTradeContent /></Suspense>;
}
