"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { Check, Globe2, ShieldCheck, TrendingDown, IndianRupee } from "lucide-react";
import { Card } from "@/features/shared/components/ui";

/**
 * Frame for every signed-out screen: sign in, sign up, password reset and
 * terms. Desktop shows what Edgecipline does beside the form; phones get the
 * form alone with the brand above it.
 *
 * `aside={false}` drops the product panel for focused one-task screens.
 * `hero` is the sign-in / sign-up treatment: centred app-icon brand, glow
 * background, larger headline.
 * `deskTitle` / `deskSubtitle` replace the title inside the form card when the
 * desktop panel is showing, so the brand line isn't said twice on one screen.
 */
export default function AuthShell({
  title, subtitle, deskTitle, deskSubtitle,
  children, footer, aside = true, wide = false, hero = false,
}) {
  const splitTitle = aside && deskTitle;
  const splitSub = aside && deskSubtitle;
  return (
    <div className={`ec-app ec-auth${aside ? " ec-auth--split" : ""}${hero ? " ec-auth--hero" : ""}`}>
      {hero && <HeroChart />}
      {aside && (
        <aside className="ec-auth__aside" aria-label="About Edgecipline">
          <div className="ec-auth__brand">
            <img src="/logo.png" alt="" width={30} height={30} />
            <span>Edgecipline</span>
          </div>

          <div className="ec-auth__pitch">
            <h2>Trade your plan, <span>not your mood.</span></h2>
            <p>A trading journal that shows you where discipline slips, and what it costs.</p>
          </div>

          <Showcase />

          <ul className="ec-auth__trust">
            <li><Globe2 size={14} aria-hidden="true" />Forex</li>
            <li><IndianRupee size={14} aria-hidden="true" />Indian markets</li>
            <li><ShieldCheck size={14} aria-hidden="true" />Private by default</li>
          </ul>
        </aside>
      )}

      <div className="ec-auth__col">
        <div className="ec-auth__brand ec-auth__brand--top">
          {hero ? (
            <span className="ec-auth__logo-tile" aria-hidden="true">
              <img src="/logo.png" alt="" width={38} height={38} />
            </span>
          ) : (
            <img src="/logo.png" alt="" width={28} height={28} />
          )}
          <span>Edgecipline</span>
        </div>

        <main className={`ec-auth__card${wide ? " ec-auth__card--wide" : ""}`}>
          {(title || splitTitle) && (
            <h1 className="ec-auth__title">
              {splitTitle ? (
                <>
                  <span className="ec-auth__phone-only">{title}</span>
                  <span className="ec-auth__desk-only">{deskTitle}</span>
                </>
              ) : title}
            </h1>
          )}
          {(subtitle || splitSub) && (
            <p className="ec-auth__sub">
              {splitSub ? (
                <>
                  <span className="ec-auth__phone-only">{subtitle}</span>
                  <span className="ec-auth__desk-only">{deskSubtitle}</span>
                </>
              ) : subtitle}
            </p>
          )}
          {children}
        </main>

        {footer && <div className="ec-auth__after">{footer}</div>}

        <nav className="ec-auth__legal" aria-label="Legal">
          <Link href="/privacy-policy">Privacy</Link>
          <span aria-hidden="true">·</span>
          <Link href="/terms">Terms</Link>
          <span aria-hidden="true">·</span>
          <Link href="/support">Help</Link>
        </nav>
      </div>
    </div>
  );
}

// Product showcase for the signed-out desktop panel: a layered sample of the
// app (equity curve, Mind Score, Leak Scan). Fixed example values, never the
// visitor's data, and hidden from screen readers.
const SHOW_LINE = "M0 118 C30 112 44 96 70 100 S112 84 136 70 S178 78 200 60 S244 36 268 42 S314 20 340 14";
const RING_C = 2 * Math.PI * 26;

const PILL_WINS = ["Journaled today", "Followed your rules", "Sat out on purpose"];

function Showcase() {
  const ref = useRef(null);

  // Gentle depth: the cards drift a few pixels with the pointer. Writes two
  // CSS variables, once per frame at most. Off for touch and reduced motion.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === "undefined") return undefined;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fine = window.matchMedia("(pointer: fine)");
    if (still.matches || !fine.matches) return undefined;
    let frame = 0;
    const onMove = (e) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const x = (e.clientX / window.innerWidth) * 2 - 1;
        const y = (e.clientY / window.innerHeight) * 2 - 1;
        el.style.setProperty("--ec-mx", x.toFixed(3));
        el.style.setProperty("--ec-my", y.toFixed(3));
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="ec-auth__show" aria-hidden="true" ref={ref}>
      <Card className="ec-auth__show-main">
        <div className="ec-auth__show-head">
          <span>
            <span className="ec-auth__show-kicker">Equity curve · last 30 days</span>
            <span className="ec-auth__show-value">+₹38,450</span>
          </span>
        </div>
        <svg className="ec-auth__show-chart" viewBox="0 0 340 130" preserveAspectRatio="none" focusable="false">
          <defs>
            <linearGradient id="ec-auth-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className="ec-auth__stop-top" />
              <stop offset="100%" className="ec-auth__stop-bottom" />
            </linearGradient>
          </defs>
          <path className="ec-auth__show-area" d={`${SHOW_LINE} L340 130 L0 130 Z`} />
          <path className="ec-auth__show-line" d={SHOW_LINE} pathLength="1" />
          <circle className="ec-auth__show-ping" cx="340" cy="14" r="4" />
          <circle className="ec-auth__show-dot" cx="340" cy="14" r="4" />
        </svg>
        <div className="ec-auth__show-stats">
          <span><strong>9 of 10</strong>days on plan</span>
          <span><strong>42</strong>trades journaled</span>
          <span><strong>3</strong>days sat out on purpose</span>
        </div>
      </Card>

      <Card className="ec-auth__show-float ec-auth__show-score">
        <svg className="ec-auth__show-ring" viewBox="0 0 64 64" focusable="false">
          <circle className="ec-auth__show-ring-bg" cx="32" cy="32" r="26" />
          <circle
            className="ec-auth__show-ring-fg" cx="32" cy="32" r="26"
            strokeDasharray={`${RING_C} ${RING_C}`}
            strokeDashoffset={RING_C * 0.22}
          />
        </svg>
        <span>
          <span className="ec-auth__show-num" />
          <span className="ec-auth__show-kicker">Mind Score</span>
        </span>
      </Card>

      <Card className="ec-auth__show-float ec-auth__show-leak">
        <div className="ec-auth__show-leak-row">
          <span className="ec-auth__show-leak-icon"><TrendingDown size={14} /></span>
          <span className="ec-auth__show-leak-text">
            <span className="ec-auth__show-kicker">Leak Scan · top leak</span>
            <strong>Moved stop-loss after entry</strong>
          </span>
          <span className="ec-auth__show-loss">−₹4,200</span>
        </div>
      </Card>

      <span className="ec-auth__show-pill">
        <Check size={14} />
        <span className="ec-auth__show-pill-words">
          {PILL_WINS.map((w) => <span key={w}>{w}</span>)}
        </span>
      </span>
    </div>
  );
}

// Equity curve behind the hero brand: a climb with two pullbacks, ending on a
// "live price" dot. Hidden by default; the Android-only CSS in
// design-system.css shows it and draws it in on a loop.
// Uniformly scaled (slice), so the stroke stays even and the dash draw-in
// (pathLength=1) maps cleanly onto the line.
const CHART_LINE = "M0 196 L38 178 L68 186 L104 143 L138 154 L174 111 L208 126 L248 81 L280 93 L318 51 L352 61 L392 26";

function HeroChart() {
  return (
    <svg className="ec-auth__chart" aria-hidden="true" focusable="false" viewBox="0 0 400 210" preserveAspectRatio="xMidYMid slice">
      <path className="ec-auth__chart-area" d={`${CHART_LINE} L392 210 L0 210 Z`} />
      <path className="ec-auth__chart-line" d={CHART_LINE} pathLength="1" />
      <circle className="ec-auth__chart-ping" cx="392" cy="26" r="5" />
      <circle className="ec-auth__chart-dot" cx="392" cy="26" r="5" />
    </svg>
  );
}

/** Inline message box for auth forms. tone: "error" | "success" | "info" */
export function AuthNotice({ tone = "error", title, children }) {
  return (
    <div className={`ec-auth__notice ec-auth__notice--${tone}`} role={tone === "error" ? "alert" : "status"}>
      {title && <strong>{title}</strong>}
      {children && <div>{children}</div>}
    </div>
  );
}
