"use client";

import { Sparkles, ArrowRight } from "lucide-react";

// Suggested questions.
//   layout="grid": cards in the empty chat (2 columns, 1 on very narrow).
//   layout="row":  one row that scrolls sideways (wrapped chips stacked 2-3
//                  rows above the composer and ate a third of a phone screen),
//                  with a fade on the edge so a cut-off chip reads as "more".
export default function CoachQuickPrompts({ prompts = [], onSelect, disabled, layout = "row" }) {
  if (!prompts.length) return null;
  const grid = layout === "grid";
  return (
    <div className={grid ? "cqp-grid" : "cqp"} role="group" aria-label="Suggested questions">
      {prompts.map((p) => (
        <button
          key={p.id}
          type="button"
          className={grid ? "cqp-card" : "cqp-chip"}
          onClick={() => onSelect?.(p)}
          disabled={disabled}
        >
          <Sparkles size={grid ? 16 : 12} className="cqp-icon" aria-hidden />
          <span className="cqp-label">{p.label}</span>
          {grid && <ArrowRight size={16} className="cqp-arrow" aria-hidden />}
        </button>
      ))}
      <style jsx>{`
        .cqp {
          display: flex;
          gap: 8px;
          overflow-x: auto;
          scroll-snap-type: x proximity;
          /* Without this, snapping to the first chip ignores the padding
             and parks it against the card edge. */
          scroll-padding-inline: 16px;
          scrollbar-width: none;
          -webkit-overflow-scrolling: touch;
          /* Let chips run to the screen edge instead of clipping at the padding. */
          margin: 0 -16px;
          padding: 4px 16px;
          mask-image: linear-gradient(to right, black calc(100% - 32px), transparent);
          -webkit-mask-image: linear-gradient(to right, black calc(100% - 32px), transparent);
        }
        .cqp::-webkit-scrollbar { display: none; }
        .cqp-chip {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          flex-shrink: 0;
          white-space: nowrap;
          scroll-snap-align: start;
          min-height: 40px;
          padding: 0 16px;
          border-radius: 999px;
          border: 1px solid var(--ec-border);
          background: var(--ec-surface);
          color: var(--ec-text);
          font: inherit;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          touch-action: manipulation;
          transition: background var(--ec-dur-1) var(--ec-ease), border-color var(--ec-dur-1) var(--ec-ease);
        }

        .cqp-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 8px;
          width: 100%;
          text-align: left;
        }
        .cqp :global(.cqp-icon), .cqp-grid :global(.cqp-icon) { color: var(--ec-accent); flex-shrink: 0; }
        .cqp-label { min-width: 0; }
        .cqp-grid :global(.cqp-arrow) { display: none; }
        /* Phones: one tappable row per question, easier to scan than two
           cramped columns. */
        @media (max-width: 419px) {
          .cqp-grid { grid-template-columns: minmax(0, 1fr); }
          .cqp-card { flex-direction: row; align-items: center; min-height: 56px; }
          .cqp-card .cqp-label { flex: 1; }
          .cqp-grid :global(.cqp-arrow) { display: inline; color: var(--ec-text-3); flex-shrink: 0; }
        }
        .cqp-card {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 8px;
          min-height: 72px;
          padding: 12px;
          border-radius: var(--ec-r-md);
          border: 1px solid var(--ec-border);
          background: var(--ec-surface-2);
          color: var(--ec-text);
          font: inherit;
          font-size: 14px;
          font-weight: 600;
          line-height: 1.35;
          text-align: left;
          cursor: pointer;
          touch-action: manipulation;
          transition: background var(--ec-dur-1) var(--ec-ease), border-color var(--ec-dur-1) var(--ec-ease), transform var(--ec-dur-1) var(--ec-ease);
        }
        .cqp-card:hover:not(:disabled), .cqp-chip:hover:not(:disabled) { border-color: var(--ec-accent); }
        .cqp-card:active:not(:disabled), .cqp-chip:active:not(:disabled) { background: var(--ec-accent-soft); }
        .cqp-card:active:not(:disabled) { transform: scale(0.98); }
        .cqp-card:disabled, .cqp-chip:disabled { opacity: 0.55; cursor: default; }
        @media (prefers-reduced-motion: reduce) { .cqp-card, .cqp-chip { transition: none; } .cqp-card:active { transform: none; } }
      `}</style>
    </div>
  );
}
