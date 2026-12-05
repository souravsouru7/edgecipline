// When is a trader out of Coach questions, and what to tell them. Pure, for
// `node --test`. `quota` is GET /coach/quota (also streamed with each reply):
//   free:    { premium: false, limit, remaining, resetsAt }
//   paid:    { premium: true, tierLabel, daily: { limit, remaining, resetsAt }, monthly: {…} }

export function isOutOfQuestions(quota) {
  if (!quota) return false;
  if (!quota.premium) return Number(quota.remaining) <= 0;
  return Boolean(
    (quota.daily && Number(quota.daily.remaining) <= 0) ||
    (quota.monthly && Number(quota.monthly.remaining) <= 0)
  );
}

function sameLocalDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * One calm line for a paid plan that has used its questions, or null.
 * The monthly cap wins when both are used up (it lasts longer).
 */
export function paidLimitLine(quota, now = new Date()) {
  if (!quota?.premium || !isOutOfQuestions(quota)) return null;
  const monthlyOut = quota.monthly && Number(quota.monthly.remaining) <= 0;
  const part = monthlyOut ? quota.monthly : quota.daily;
  const limit = Number(part?.limit) > 0 ? `${part.limit} ` : "";
  const reset = part?.resetsAt ? new Date(part.resetsAt) : null;
  const valid = reset && !Number.isNaN(reset.getTime());
  if (monthlyOut) {
    const when = valid ? reset.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "next month";
    return `You've used this month's ${limit}questions. Coach is back on ${when}.`;
  }
  if (!valid) return `You've used today's ${limit}questions. Coach is back tomorrow.`;
  const time = reset.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  const day = sameLocalDay(reset, now) ? "" : sameLocalDay(reset, tomorrow) ? " tomorrow" : ` on ${reset.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
  return `You've used today's ${limit}questions. Coach is back at ${time}${day}.`;
}
