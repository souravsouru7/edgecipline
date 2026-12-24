"use client";

// Shared pieces of the designed PDFs (Patterns, Coach Letter): the logo, the
// header card and the A4 page. Always dark, in both app themes: they read only
// the --ec-pdf-* tokens. The capitals and the amber accent belong to these
// printed reports, not to the app's screens.

import "./pdfKit.css";

export function PdfLogo({ small = false }) {
  // eslint-disable-next-line @next/next/no-img-element -- captured to a canvas, needs a plain <img>
  return <img className={`ec-pdf__logo${small ? " ec-pdf__logo--small" : ""}`} src="/brand-opener-logo-dark.png" alt="Edgecipline" />;
}

export function PdfHeader({ badge, dateLabel, date, title, children }) {
  return (
    <div className="ec-pdf__header">
      <div className="ec-pdf__header-top">
        <PdfLogo />
        <div className="ec-pdf__meta">
          <span className="ec-pdf__badge">{badge}</span>
          <span>{dateLabel}: <b>{date}</b> &nbsp;·&nbsp; <b>edgecipline.com</b></span>
        </div>
      </div>
      <div className="ec-pdf__header-bottom">
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

/** One A4 sheet. `data-pdf-*` marks what renderPdf.js measures and captures. */
export function PdfPage({ number, total, children }) {
  return (
    <div className="ec-pdf__page" data-pdf-page="">
      <div className="ec-pdf__body" data-pdf-body="">{children}</div>
      <div className="ec-pdf__footer">
        <span>EDGECIPLINE · DISCIPLINE OVER EMOTION · edgecipline.com</span>
        <span>Page {number} of {total}</span>
      </div>
    </div>
  );
}
