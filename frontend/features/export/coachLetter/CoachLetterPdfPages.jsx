"use client";

// The Coach Letter PDF: header, four figures, then the letter as a card.
// Drawn off screen by exportCoachLetterPdf.jsx.

import { SIGNATURE } from "@/features/coach-letter/letterView.mjs";
import { PdfHeader, PdfPage } from "../pdfKit/PdfParts";

function LetterBlock({ block }) {
  switch (block.type) {
    case "greeting":
      return <div className="ec-pdf__greeting" data-pdf-block="">{block.text}</div>;
    case "text":
      return (
        <p data-pdf-block="">
          {block.parts.map((part, i) => (part.tone ? <b key={i} className={`ec-pdf--${part.tone}`}>{part.text}</b> : part.text))}
        </p>
      );
    case "costs":
      return (
        <div className="ec-pdf__costs ec-pdf--red" data-pdf-block="">
          <div className="ec-pdf__costs-head">
            <span className="ec-pdf__label">Emotional &amp; entry cost breakdown</span>
            {block.total && <b className="ec-pdf--red">Total emotion cost: {block.total}</b>}
          </div>
          {block.rows.map((row) => (
            <div key={row.name} className="ec-pdf__cost">
              <span><strong>{row.name}</strong> <span className="ec-pdf__muted">{row.trades}</span></span>
              <span className="ec-pdf__track"><span className={`ec-pdf__fill ec-pdf--${row.tone}`} style={{ width: `${Math.max(1, row.share)}%` }} /></span>
              <span className={`ec-pdf__amount ec-pdf--${row.tone}`}>{row.amount}</span>
            </div>
          ))}
        </div>
      );
    case "goal":
      return (
        <div className="ec-pdf__goal ec-pdf--green" data-pdf-block="">
          <div className="ec-pdf__label">Main goal for next month</div>
          {block.text}
        </div>
      );
    case "sign":
      return (
        <div className="ec-pdf__sign" data-pdf-block="">
          <div><strong>{SIGNATURE}</strong><span className="ec-pdf__muted">Behavioral discipline &amp; trading performance review</span></div>
          <span className="ec-pdf__motto">DISCIPLINE OVER EMOTION</span>
        </div>
      );
    default:
      return null;
  }
}

/** @param {object[][]} pages letter blocks per page */
export default function CoachLetterPdfPages({ pages, cards, monthLabel, name }) {
  return (
    <div className="ec-pdf">
      {pages.map((blocks, i) => (
        <PdfPage key={i} number={i + 1} total={pages.length}>
          {i === 0 && (
            <PdfHeader badge="Monthly coach letter" dateLabel="Period" date={monthLabel} title="Performance reflection">
              {name && <p>Prepared for <b>{name}</b></p>}
            </PdfHeader>
          )}
          {i === 0 && cards.length > 0 && (
            <div className="ec-pdf__row">
              {cards.map((card) => (
                <div key={card.label} className="ec-pdf__fact">
                  <div className="ec-pdf__caps">{card.label}</div>
                  <div className={`ec-pdf__big ec-pdf--${card.tone}`}>{card.value}</div>
                  <div className="ec-pdf__muted">{card.change && <b className={`ec-pdf--${card.change.tone}`}>{card.change.text}</b>} {card.note}</div>
                </div>
              ))}
            </div>
          )}
          <div className="ec-pdf__letter" data-pdf-letter="">
            {blocks.map((block, n) => <LetterBlock key={n} block={block} />)}
          </div>
        </PdfPage>
      ))}
    </div>
  );
}
