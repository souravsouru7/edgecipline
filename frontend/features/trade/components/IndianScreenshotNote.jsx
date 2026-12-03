"use client";

import { Info } from "lucide-react";
import { Card } from "@/features/shared/components/ui";
import { missingIndianFields } from "@/features/trade/utils/indianMissingFields.mjs";
import "./indianScreenshotNote.css";

/**
 * Indian market only. Says honestly what a broker screenshot can fill in.
 * mode="before": shown before upload.
 * mode="after":  lists the fields the screenshot didn't show; hidden when
 *                nothing is missing.
 */
export default function IndianScreenshotNote({ mode = "before", trades = [], isEquity = false }) {
  if (mode === "after") {
    const missing = missingIndianFields(trades, { isEquity });
    if (missing.length === 0) return null;
    const multi = missing.some((f) => f.total > 1);
    return (
      <Card className="ec-indnote" role="note" aria-label="Fields to fill in">
        <Info className="ec-indnote__icon" size={20} aria-hidden="true" />
        <div className="ec-indnote__body">
          <p className="ec-indnote__title">Not on your screenshot — please fill these in</p>
          <ul className="ec-indnote__list">
            {missing.map((f) => (
              <li key={f.key}>
                {f.label}
                {multi && <span className="ec-indnote__count"> ({f.missing} of {f.total} trades)</span>}
              </li>
            ))}
          </ul>
          <p className="ec-indnote__text">We leave a field empty rather than guess.</p>
        </div>
      </Card>
    );
  }

  return (
    <Card className="ec-indnote" role="note" aria-label="What the screenshot fills in">
      <Info className="ec-indnote__icon" size={20} aria-hidden="true" />
      <div className="ec-indnote__body">
        <p className="ec-indnote__title">What the screenshot fills in</p>
        <p className="ec-indnote__text">
          We read the instrument, strike, CE/PE and P&amp;L from your broker screenshot. Buy/sell, quantity,
          entry and exit price, expiry and date are filled in only when they&apos;re shown on screen.
        </p>
        <p className="ec-indnote__text">
          After you close a trade, most Positions screens show Qty 0 and Avg 0.00, so you&apos;ll type those in
          yourself. Tip: a Tradebook or P&amp;L statement screenshot shows more.
        </p>
      </div>
    </Card>
  );
}
