"use client";

// Shows the server's post-save upgrade prompt (Strategy PDF Section 5 #3):
// "This cost ₹2,300. Pro shows how to stop it." Mounted once in
// app/providers. Waits until the save screen has moved on and the Mind
// reward sheet / any dialog is gone, so it never stacks on another pop-up.

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { subscribeUpgradePrompt } from "@/features/premium/upgradePromptBus";
import { claimUpsellSlot } from "@/features/premium/utils/upsellBudget.mjs";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

// Mind reward sheet: ~1.5s settle + ~4.5s on screen (MindRewardHost).
const WAIT_MS = 6500;
const MAX_WAIT_MS = 30000;

function somethingElseOpen() {
  return Boolean(document.querySelector('[aria-modal="true"], .ec-mind-celebrate, .ec-mind-micro'));
}

export default function UpgradePromptHost() {
  const router = useRouter();
  const [prompt, setPrompt] = useState(null);
  const timer = useRef(null);

  useEffect(() => {
    const unsubscribe = subscribeUpgradePrompt((next) => {
      clearTimeout(timer.current);
      const started = Date.now();
      const tryShow = () => {
        if (somethingElseOpen() && Date.now() - started < MAX_WAIT_MS) {
          timer.current = setTimeout(tryShow, 1000);
          return;
        }
        // One upsell prompt per session (upsellBudget).
        if (claimUpsellSlot("prompt", `after-save:${next?.kind || "prompt"}`)) setPrompt(next);
      };
      timer.current = setTimeout(tryShow, WAIT_MS);
    });
    return () => {
      unsubscribe();
      clearTimeout(timer.current);
    };
  }, []);

  const close = useCallback(() => setPrompt(null), []);
  const goPro = useCallback(() => {
    setPrompt(null);
    router.push(pricingHref(prompt?.upgradeTier || "pro", "after-save"));
  }, [prompt, router]);

  if (!prompt) return null;

  return (
    <div
      role="dialog"
      aria-label="Upgrade suggestion"
      className="ec-float-card"
      style={{
        background: "var(--ec-surface, #FFFFFF)",
        color: "var(--ec-text, #0F1923)",
        border: "1px solid var(--ec-border, #E2E8F0)",
        borderRadius: 18,
        boxShadow: "0 24px 60px -18px rgba(15,25,35,0.45)",
        padding: "16px 18px",
        fontFamily: "var(--ec-font-sans)",
      }}
    >
      <div style={{ fontSize: 17, fontWeight: 800, color: "var(--ec-danger, #D63B3B)" }}>{prompt.title}</div>
      <div style={{ fontSize: 14, marginTop: 4, color: "var(--ec-text-2, #475569)" }}>{prompt.text}</div>
      <div style={{ display: "flex", gap: 10, marginTop: 12, justifyContent: "flex-end" }}>
        <button
          type="button"
          onClick={close}
          style={{ minHeight: 40, padding: "0 14px", borderRadius: 10, border: "1px solid var(--ec-border, #E2E8F0)", background: "transparent", color: "var(--ec-text-2, #475569)", fontWeight: 700, cursor: "pointer" }}
        >
          Not now
        </button>
        <button
          type="button"
          onClick={goPro}
          style={{ minHeight: 40, padding: "0 16px", borderRadius: 10, border: "none", background: "var(--ec-accent)", color: "var(--ec-on-accent)", fontWeight: 800, cursor: "pointer" }}
        >
          {prompt.upgradeTier ? `Unlock with ${prompt.upgradeTier.charAt(0).toUpperCase()}${prompt.upgradeTier.slice(1)}` : "See plans"}
        </button>
      </div>
    </div>
  );
}
