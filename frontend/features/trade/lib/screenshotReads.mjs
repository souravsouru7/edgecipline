// Screenshot reads left, from GET /upload/quota. Pure, so it is tested.
//
// Free: lifetime reads in ONE market (quota.free).
// Paid: a daily and a monthly allowance shared by both markets; the one that
// runs out first is the one shown.

const NEXT_TIER = { free: "starter", starter: "pro", pro: "elite", elite: null };
const TIER_NAME = { free: "Free", starter: "Starter", pro: "Pro", elite: "Elite" };

export function readsFromQuota(quota) {
  if (!quota) return null;
  const free = quota.free;
  if (free && Number.isFinite(Number(free.limit))) {
    return {
      paid: false,
      tier: "free",
      market: free.market,
      limit: Number(free.limit),
      used: Number(free.used) || 0,
      remaining: Math.max(0, Number(free.remaining) || 0),
    };
  }
  const day = quota.daily;
  if (!day || !Number.isFinite(Number(day.limit)) || day.remaining == null) return null;
  const month = quota.monthly;
  const monthTighter = month && month.remaining != null && Number(month.remaining) < Number(day.remaining);
  const pick = monthTighter ? month : day;
  return {
    paid: true,
    tier: quota.tier || null,
    period: monthTighter ? "month" : "day",
    limit: Number(pick.limit),
    used: Number(pick.used) || 0,
    remaining: Math.max(0, Number(pick.remaining) || 0),
  };
}

// "1 of 2 free screenshot reads left · Forex" / "15 of 20 screenshot reads left today".
export function screenshotReadsLabel(reads, marketName) {
  if (!reads) return null;
  const noun = (n) => (n === 1 ? "read" : "reads");
  if (reads.paid) {
    const when = reads.period === "month" ? "this month" : "today";
    if (reads.remaining <= 0) return `No screenshot reads left ${when}`;
    return `${reads.remaining} of ${reads.limit} screenshot ${noun(reads.limit)} left ${when}`;
  }
  const where = marketName ? ` · ${marketName}` : "";
  if (reads.remaining <= 0) return `No free screenshot reads left${where}`;
  return `${reads.remaining} of ${reads.limit} free screenshot ${noun(reads.limit)} left${where}`;
}

// Copy for the "reads used up" card. `upgrade` is null on the top plan.
export function readLimitCopy(reads, marketName) {
  if (reads?.paid) {
    const plan = TIER_NAME[reads.tier] || "Your plan";
    const next = NEXT_TIER[reads.tier] || null;
    const per = reads.period === "month" ? "a month" : "a day";
    return {
      title: reads.period === "month" ? "You've used this month's screenshot reads" : "You've used today's screenshot reads",
      text: `${plan} includes ${reads.limit} screenshot reads ${per}. You can still log this trade by typing it in.`,
      upgrade: next ? { tier: next, label: `Unlock with ${TIER_NAME[next]}` } : null,
    };
  }
  return {
    title: "You've used your free screenshot reads here",
    text: `Free includes ${reads?.limit || 2} screenshot reads in ${marketName}. You can still log this trade by typing it in.`,
    upgrade: { tier: "starter", label: "Unlock with Starter" },
  };
}
