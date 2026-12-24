"use client";

// The Patterns PDF as A4 pages (794 × 1123 px), drawn off screen by
// exportPatternsPdf.js and photographed one page at a time.

import { MARKETS, confidenceTone, longestTable, niceTicks, shorten, twoLines } from "./patternsReport.mjs";
import { PdfHeader, PdfLogo, PdfPage } from "../pdfKit/PdfParts";

function Pill({ level, long }) {
  return <span className={`ec-pdf__pill ec-pdf--${confidenceTone(level)}`}>{long ? `${level} confidence` : level}</span>;
}

// ── Charts (plain SVG) ───────────────────────────────────────────────────────

const PLOT_TOP = 38;
const PLOT_HEIGHT = 148;

function BarChart({ chart, width, percentTop }) {
  const percent = chart.unit === "percent";
  const values = chart.bars.map((b) => b.value);
  const ticks = percent
    ? niceTicks(0, Math.min(100, Math.max(60, percentTop + 8)), 4)
    : niceTicks(Math.min(...values), Math.max(...values), 5);
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const left = percent ? 34 : 50;
  const plotWidth = width - left - 8;
  const y = (v) => PLOT_TOP + ((hi - v) / (hi - lo)) * PLOT_HEIGHT;
  const slot = plotWidth / chart.bars.length;
  const barWidth = Math.min(46, slot * 0.54);
  // Room under the plot for the label of a bar that reaches the lowest tick.
  const axisY = PLOT_TOP + PLOT_HEIGHT + (lo < 0 ? 14 : 0);

  return (
    <svg className="ec-pdf__svg" width={width} height={axisY + 40} viewBox={`0 0 ${width} ${axisY + 40}`}>
      <text className="ec-pdf__chart-title" x={left} y={14}>{chart.title}</text>
      {chart.base != null && (
        <g>
          <line className="ec-pdf__base" x1={width - 104} x2={width - 84} y1={10} y2={10} />
          <text className="ec-pdf__tick" x={width - 8} y={14} textAnchor="end">{`Base ${chart.base}%`}</text>
        </g>
      )}
      {ticks.map((t) => (
        <g key={t}>
          <line className={t === 0 ? "ec-pdf__axis" : "ec-pdf__grid"} x1={left} x2={left + plotWidth} y1={y(t)} y2={y(t)} />
          <text className="ec-pdf__tick" x={left - 7} y={y(t) + 4} textAnchor="end">{percent ? `${t}%` : t.toLocaleString("en-US")}</text>
        </g>
      ))}
      {chart.bars.map((bar, i) => (
        <rect
          key={bar.name}
          className={`ec-pdf__bar ec-pdf--${bar.tone}`}
          x={left + slot * (i + 0.5) - barWidth / 2}
          width={barWidth}
          y={Math.min(y(0), y(bar.value))}
          height={Math.max(1, Math.abs(y(bar.value) - y(0)))}
        />
      ))}
      {chart.base != null && <line className="ec-pdf__base" x1={left} x2={left + plotWidth} y1={y(chart.base)} y2={y(chart.base)} />}
      {chart.bars.map((bar, i) => {
        const x = left + slot * (i + 0.5);
        return (
          <g key={bar.name}>
            <text className={`ec-pdf__value${percent ? "" : ` ec-pdf--${bar.tone}`}`} x={x} y={bar.value < 0 ? y(bar.value) + 14 : y(bar.value) - 6} textAnchor="middle">{bar.text}</text>
            {twoLines(bar.name).map((line, n) => (
              <text key={line} className="ec-pdf__name" x={x} y={axisY + 17 + n * 14} textAnchor="middle">{line}</text>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

const HBAR = { width: 640, left: 116, label: 150, row: 31 };

function HorizontalBars({ bars, note }) {
  const values = bars.map((b) => b.value);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  // Keep room beside the longest bar on each side for its label.
  const from = HBAR.left + (min < 0 ? HBAR.label : 0);
  const to = HBAR.width - (max > 0 ? HBAR.label : 0) - 8;
  const x = (v) => from + ((v - min) / (max - min || 1)) * (to - from);
  const bottom = 6 + bars.length * HBAR.row;
  const ticks = niceTicks(min, max, 4).filter((t) => x(t) >= HBAR.left && x(t) <= HBAR.width - 20);
  return (
    <svg className="ec-pdf__svg" width={HBAR.width} height={bottom + 24} viewBox={`0 0 ${HBAR.width} ${bottom + 24}`}>
      {ticks.map((t) => (
        <g key={t}>
          {t !== 0 && <line className="ec-pdf__grid" x1={x(t)} x2={x(t)} y1={4} y2={bottom} />}
          <text className="ec-pdf__tick" x={x(t)} y={bottom + 17} textAnchor="middle">{t.toLocaleString("en-US")}</text>
        </g>
      ))}
      {bars.map((bar, i) => {
        const mid = 6 + (i + 0.5) * HBAR.row;
        const negative = bar.value < 0;
        return (
          <g key={bar.name}>
            <text className="ec-pdf__hname" x={HBAR.left - 8} y={mid + 4} textAnchor="end">{shorten(bar.name, 15)}</text>
            <rect
              className={`ec-pdf__bar ec-pdf--${bar.tone}`}
              x={Math.min(x(0), x(bar.value))}
              width={Math.max(1, Math.abs(x(bar.value) - x(0)))}
              y={mid - 9}
              height={18}
            />
            <text className={`ec-pdf__value ec-pdf--${bar.tone}`} x={x(bar.value) + (negative ? -6 : 6)} y={mid + 4} textAnchor={negative ? "end" : "start"}>{bar.text}</text>
          </g>
        );
      })}
      <line className="ec-pdf__axis" x1={x(0)} x2={x(0)} y1={0} y2={bottom} />
      {note && <text className="ec-pdf__tick" x={0} y={bottom + 17}>{note}</text>}
    </svg>
  );
}

// ── Blocks ───────────────────────────────────────────────────────────────────

function Table({ block, measured }) {
  const rules = block.kind === "rules";
  return (
    <table className={`ec-pdf__table${rules ? " ec-pdf__table--rules" : ""}`}>
      <thead>
        <tr>{block.columns.map((c) => <th key={c}>{c}</th>)}</tr>
      </thead>
      <tbody>
        {block.rows.map((row, i) => (
          <tr key={`${row.name}-${i}`} data-pdf-row={measured ? "" : undefined}>
            <td>
              <span className="ec-pdf__cell-name">
                {row.rank && <span className={`ec-pdf__rank ec-pdf--${row.rankTone}`}>{row.rank}</span>}
                <span>{row.name}{row.tag && <> <span className={`ec-pdf__tag ec-pdf--${row.tagTone}`}>{row.tag}</span></>}</span>
              </span>
            </td>
            <td>{row.trades}</td>
            {rules ? <td className="ec-pdf__average">{row.average}</td> : (
              <td>
                <span className="ec-pdf__rate">
                  <span className="ec-pdf__track"><span className={`ec-pdf__fill ec-pdf--${row.winRateTone}`} style={{ width: `${Math.max(3, Math.min(100, row.winRate))}%` }} /></span>
                  <b>{row.winRate}%</b>
                </span>
              </td>
            )}
            <td><Pill level={row.confidence} /></td>
            <td className={`ec-pdf__amount ec-pdf--${row.amountTone}`}>{row.amount}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Block({ block, measured, market, date }) {
  const marketName = MARKETS[market]?.label || MARKETS.forex.label;
  switch (block.type) {
    case "header":
      return (
        <PdfHeader badge={`${marketName} analytics report`} dateLabel="Report date" date={date} title="Patterns">
          <p>Repeated strengths, behavioral risk triggers, and statistical patterns across your logged trades</p>
        </PdfHeader>
      );
    case "kpis":
      return (
        <div className="ec-pdf__row">
          {block.items.map((k) => (
            <div key={k.label} className={`ec-pdf__kpi ec-pdf--${k.tone}`}>
              <div className="ec-pdf__caps">{k.label}</div>
              <div className={`ec-pdf__big ec-pdf--${k.valueTone}`}>{k.value}</div>
              <div className="ec-pdf__muted">{k.note}</div>
            </div>
          ))}
        </div>
      );
    case "top":
      return (
        <div className="ec-pdf__row">
          {block.items.map((t) => (
            <div key={t.title} className={`ec-pdf__top ec-pdf--${t.tone}`}>
              <div className="ec-pdf__top-head">
                <span className="ec-pdf__dot" />
                <b>{t.title}</b>
                <Pill level={t.confidence} long />
              </div>
              <div className="ec-pdf__caps">{t.trades}</div>
              <div className="ec-pdf__top-name">{t.name}</div>
              <div className="ec-pdf__top-stats">
                <div><div className={`ec-pdf__big ec-pdf--${t.tone}`}>{t.amount}</div><div className="ec-pdf__muted">Net P&L</div></div>
                <div><div className={`ec-pdf__big ec-pdf--${t.tone}`}>{t.winRate}</div><div className="ec-pdf__muted">Win rate</div></div>
              </div>
            </div>
          ))}
        </div>
      );
    case "bars": {
      // Win-rate charts side by side share one scale, so their bars compare.
      const percentTop = Math.max(...block.charts.flatMap((c) => [c.base || 0, ...c.bars.map((b) => b.value)]));
      return (
        <div className="ec-pdf__chart">
          {block.charts.map((chart) => <BarChart key={chart.title} chart={chart} percentTop={percentTop} width={block.charts.length > 1 ? 312 : 640} />)}
        </div>
      );
    }
    case "hbars":
      return <div className="ec-pdf__chart"><HorizontalBars bars={block.bars} note={block.note} /></div>;
    case "label":
      return <div className={`ec-pdf__label ec-pdf--${block.tone}`}>{block.text}</div>;
    case "streaks":
      return (
        <div className="ec-pdf__row ec-pdf__row--tight">
          {block.items.map((s) => (
            <div key={s.name} className={`ec-pdf__streak ec-pdf--${s.tone}`}>
              <b>{s.name}</b>
              <div className={`ec-pdf__big ec-pdf--${s.tone}`}>{s.winRate}</div>
              <div className="ec-pdf__muted">Win rate</div>
              <div className={`ec-pdf__amount ec-pdf--${s.amountTone}`}>{s.amount}</div>
              <div className="ec-pdf__muted">{s.note}</div>
            </div>
          ))}
        </div>
      );
    case "table":
      return <Table block={block} measured={measured} />;
    case "insight":
      return <div className={`ec-pdf__insight ec-pdf--${block.tone}`}><b>{block.title}</b> {block.text}</div>;
    case "notes":
      return block.items.map((n) => (
        <div key={n.label} className={`ec-pdf__note ec-pdf--${n.tone}`}>
          <div className="ec-pdf__label">{n.label}</div>
          <div>{n.text}</div>
        </div>
      ));
    case "closing":
      return (
        <div className="ec-pdf__closing">
          <PdfLogo small />
          <div className="ec-pdf__meta">
            <b>{marketName} analytics · Patterns report</b>
            <span>Generated {date} &nbsp;·&nbsp; edgecipline.com</span>
          </div>
        </div>
      );
    default:
      return null;
  }
}

function Section({ section, market, date }) {
  const longest = longestTable(section);
  const blocks = section.blocks.map((block, i) => <Block key={i} block={block} measured={i === longest} market={market} date={date} />);
  if (section.plain) return <div className="ec-pdf__plain" data-pdf-section="">{blocks}</div>;
  return (
    <section className={`ec-pdf__card ec-pdf--${section.tone}`} data-pdf-section="">
      <div className="ec-pdf__card-head">
        <span className="ec-pdf__dot" />
        <h2>{section.title}{section.continued ? " (continued)" : ""}</h2>
        <span className="ec-pdf__muted">{section.subtitle}</span>
      </div>
      {blocks}
    </section>
  );
}

/** @param {object[][]} pages sections per page */
export default function PatternsPdfPages({ pages, market = "forex", date }) {
  return (
    <div className="ec-pdf">
      {pages.map((sections, i) => (
        <PdfPage key={i} number={i + 1} total={pages.length}>
          {sections.map((s) => <Section key={s.id} section={s} market={market} date={date} />)}
        </PdfPage>
      ))}
    </div>
  );
}
