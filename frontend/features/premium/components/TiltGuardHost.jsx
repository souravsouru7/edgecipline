"use client";

// Tilt Guard (build-plan job 23, Pro and up): after a save that makes losses
// in a row, shows "2 losses in a row. Last 5 times, your next trade lost
// ₹1,900 avg. Take a break." Mounted once in app/providers. Waits for the
// save screen / Mind reward sheet like UpgradePromptHost so pop-ups never
// stack. "Take a 15-min break" only starts a reminder countdown — nothing is
// ever locked.

import { useCallback, useEffect, useRef, useState } from "react";
import { subscribeTiltGuard } from "@/features/premium/tiltGuardBus";
import { BREAK_STORAGE_KEY, breakEndsAt, breakLeftLabel, lostLine } from "@/features/premium/utils/tiltGuard.mjs";

const WAIT_MS = 6500;
const MAX_WAIT_MS = 30000;

function somethingElseOpen() {
  return Boolean(document.querySelector('[aria-modal="true"], .ec-mind-celebrate, .ec-mind-micro, [aria-label="Upgrade suggestion"]'));
}

function readBreak() {
  try {
    const v = Number(window.localStorage.getItem(BREAK_STORAGE_KEY));
    return Number.isFinite(v) && v > Date.now() ? v : null;
  } catch {
    return null;
  }
}

function writeBreak(value) {
  try {
    if (value) window.localStorage.setItem(BREAK_STORAGE_KEY, String(value));
    else window.localStorage.removeItem(BREAK_STORAGE_KEY);
  } catch {
    // Storage blocked: the countdown still runs for this page view.
  }
}

const card = {
  position: "fixed",
  left: "50%",
  bottom: "max(16px, env(safe-area-inset-bottom, 0px))",
  transform: "translateX(-50%)",
  width: "min(440px, calc(100vw - 32px))",
  zIndex: 900,
  background: "var(--ec-surface, #FFFFFF)",
  color: "var(--ec-text, #0F1923)",
  border: "1px solid var(--ec-warning, #D97706)",
  borderRadius: 18,
  boxShadow: "0 24px 60px -18px rgba(15,25,35,0.45)",
  padding: "16px 18px",
  fontFamily: "var(--ec-font-sans, 'Plus Jakarta Sans', sans-serif)",
};

const btn = {
  minHeight: 40,
  padding: "0 14px",
  borderRadius: 10,
  fontWeight: 700,
  cursor: "pointer",
};

export default function TiltGuardHost() {
  const [warning, setWarning] = useState(null);
  const [breakUntil, setBreakUntil] = useState(null);
  const [, setTick] = useState(0);
  const timer = useRef(null);

  // A break started on another page keeps counting here.
  useEffect(() => {
    const t = setTimeout(() => setBreakUntil(readBreak()), 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeTiltGuard((next) => {
      clearTimeout(timer.current);
      const started = Date.now();
      const tryShow = () => {
        if (somethingElseOpen() && Date.now() - started < MAX_WAIT_MS) {
          timer.current = setTimeout(tryShow, 1000);
          return;
        }
        setWarning(next);
      };
      timer.current = setTimeout(tryShow, WAIT_MS);
    });
    return () => {
      unsubscribe();
      clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    if (!breakUntil) return undefined;
    const id = setInterval(() => {
      if (!breakLeftLabel(breakUntil)) {
        setBreakUntil(null);
        writeBreak(null);
      } else {
        setTick((n) => n + 1);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [breakUntil]);

  const dismiss = useCallback(() => setWarning(null), []);
  const startBreak = useCallback(() => {
    const until = breakEndsAt();
    writeBreak(until);
    setBreakUntil(until);
    setWarning(null);
  }, []);
  const endBreak = useCallback(() => {
    writeBreak(null);
    setBreakUntil(null);
  }, []);

  const left = breakUntil ? breakLeftLabel(breakUntil) : null;

  if (warning) {
    const extra = lostLine(warning);
    return (
      <div role="dialog" aria-label="Tilt Guard" style={card}>
        <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--ec-warning, #D97706)" }}>Tilt Guard</div>
        <div style={{ fontSize: 17, fontWeight: 800, marginTop: 4 }}>{warning.title}</div>
        <div style={{ fontSize: 14, marginTop: 4, color: "var(--ec-text-2, #475569)" }}>{warning.text}</div>
        {extra && <div style={{ fontSize: 12, marginTop: 4, color: "var(--ec-text-3, #94A3B8)" }}>{extra}</div>}
        <div style={{ display: "flex", gap: 10, marginTop: 12, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button type="button" onClick={dismiss} style={{ ...btn, border: "1px solid var(--ec-border, #E2E8F0)", background: "transparent", color: "var(--ec-text-2, #475569)" }}>
            I&apos;m okay
          </button>
          <button type="button" onClick={startBreak} style={{ ...btn, border: "none", background: "var(--ec-accent, #0D9E6E)", color: "#FFFFFF", fontWeight: 800 }}>
            Take a 15-min break
          </button>
        </div>
      </div>
    );
  }

  if (!left) return null;
  return (
    <div
      role="status"
      aria-label="Break timer"
      style={{
        position: "fixed",
        right: 16,
        bottom: "max(16px, env(safe-area-inset-bottom, 0px))",
        zIndex: 850,
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "8px 12px",
        borderRadius: 999,
        background: "var(--ec-surface, #FFFFFF)",
        border: "1px solid var(--ec-border, #E2E8F0)",
        boxShadow: "0 10px 30px -12px rgba(15,25,35,0.35)",
        fontSize: 13,
        fontWeight: 700,
        color: "var(--ec-text, #0F1923)",
        fontFamily: "var(--ec-font-sans, 'Plus Jakarta Sans', sans-serif)",
      }}
    >
      <span>Break · {left} left</span>
      <button type="button" onClick={endBreak} aria-label="End break" style={{ border: 0, background: "none", cursor: "pointer", color: "var(--ec-text-2, #475569)", fontWeight: 800 }}>×</button>
    </div>
  );
}
