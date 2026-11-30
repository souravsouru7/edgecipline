// 7-day Pro taste text (Strategy PDF Section 5 #2). Pure, for `node --test`.
// `proTaste` is the server's { active, endsAt, daysLeft } from the status APIs.

export function proTasteBanner(proTaste, { proPrice = 699 } = {}) {
  if (!proTaste?.active) return null;
  const days = Number(proTaste.daysLeft) || 1;
  return {
    title: `You're trying Pro free — ${days} day${days === 1 ? "" : "s"} left.`,
    text: `Keep Pro for ₹${proPrice}/month, or go back to Starter when it ends.`,
    cta: "Keep Pro",
  };
}

// Shown on the success screen after buying Starter.
export const PRO_TASTE_WELCOME = "Bonus: Pro is unlocked free for 7 days.";
