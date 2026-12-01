"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import TradeForm from "@/features/trade/form/TradeForm";

function EditTradeContent() {
  const id = useSearchParams()?.get("id") || undefined;
  return <TradeForm key={id} market="Forex" mode="edit" tradeId={id} />;
}

export default function EditTradePage() {
  return <Suspense fallback={null}><EditTradeContent /></Suspense>;
}
