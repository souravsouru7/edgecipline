// Home's one hero card: the next best action for *now*. Pure (clock passed
// in), unit-tested for both markets. It never pushes a new trade; it points
// at the disciplined thing to do at this time of day.
//
//   first trade → tilt break → market closed (weekly report / review)
//   → pre-market (plan) → in session (tilt check) → after (log / reflect)
//
// Clocks: NSE/BSE in IST (09:15–15:30). Forex has no single open, so the
// trader's own day: before 09:00 is pre-market, 17:00+ is evening.

const IST = "Asia/Kolkata";
const NSE_OPEN = 9 * 60 + 15;
const NSE_CLOSE = 15 * 60 + 30;
const FOREX_MORNING_END = 9 * 60;
const FOREX_EVENING = 17 * 60;

function minutesInZone(now, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
    const h = Number(parts.find((p) => p.type === "hour")?.value);
    const m = Number(parts.find((p) => p.type === "minute")?.value);
    if (Number.isFinite(h) && Number.isFinite(m)) return h * 60 + m;
  } catch {
    // fall through to the device clock
  }
  return now.getHours() * 60 + now.getMinutes();
}

/** "pre" | "session" | "after" in the market's own clock. */
export function marketPhase(market, now) {
  if (market === "Indian_Market") {
    const min = minutesInZone(now, IST);
    return min < NSE_OPEN ? "pre" : min < NSE_CLOSE ? "session" : "after";
  }
  const min = now.getHours() * 60 + now.getMinutes();
  return min < FOREX_MORNING_END ? "pre" : min < FOREX_EVENING ? "session" : "after";
}

// 0 = Sunday. The server's todayKey (user's timezone) wins over the device.
function dayOfWeek(todayKey, now) {
  if (typeof todayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(todayKey)) {
    const [y, m, d] = todayKey.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  }
  return now.getDay();
}

function marketOpen(marketDay, todayKey, now) {
  if (marketDay && typeof marketDay.open === "boolean") return marketDay.open;
  const d = dayOfWeek(todayKey, now);
  return d !== 0 && d !== 6;
}

/** Monday (UTC date) of the week before `now`'s week. */
export function lastWeekStart(now) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - (day - 1) - 7);
  return d;
}

/** Last week's report not built yet (and there were trades to build it from). */
export function weeklyReportDue({ latestWeekStart, loaded, totalTrades, now }) {
  if (!loaded || !(totalTrades > 0)) return false;
  if (!latestWeekStart) return true;
  const latest = new Date(latestWeekStart);
  if (Number.isNaN(latest.getTime())) return false;
  return latest.getTime() < lastWeekStart(now).getTime() - 12 * 60 * 60 * 1000;
}

/**
 * @param {object} i
 *   market, now, totalTrades, marketDay, todayKey,
 *   today: { hadTrades, tradeCount, completed } (reflection.today),
 *   checklistToday: boolean,
 *   breakLeft: "9:12" | null (Tilt Guard break),
 *   premarketReady: boolean,
 *   weekly: { latestWeekStart, loaded },
 *   routes: marketRoutes(market)
 * @returns {{ key, title, body, cta, action: { kind: "link"|"log"|"reflect"|"none", href? } }}
 */
export function heroAction(i) {
  const { market, now, routes } = i;
  const marketName = market === "Indian_Market" ? "Indian market" : "Forex";
  const today = i.today || {};

  if (!(i.totalTrades > 0)) {
    return {
      key: "first", title: `Log your first ${marketName} trade`,
      body: "Snap a screenshot or quick-log it. Your numbers start here.",
      cta: "Log a trade", action: { kind: "log" },
    };
  }

  if (i.breakLeft) {
    return {
      key: "break", title: "You're on a break",
      body: `${i.breakLeft} left. Step away from the screen. The market will still be there.`,
      cta: null, action: { kind: "none" },
    };
  }

  const due = weeklyReportDue({ ...(i.weekly || {}), totalTrades: i.totalTrades, now });
  const weekly = {
    key: "weekly", title: "Your weekly report is ready to build",
    body: "Last week's trades, turned into what to keep and what to change.",
    cta: "Build my weekly report", action: { kind: "link", href: routes.reports },
  };
  const phase = marketPhase(market, now);

  if (!marketOpen(i.marketDay, i.todayKey, now)) {
    if (due) return weekly;
    return {
      key: "closed", title: "Market's closed. Review your week.",
      body: "A calm day is a good day to look back. Your reports are in Insights.",
      cta: "Open reports", action: { kind: "link", href: routes.reportsHub },
    };
  }

  if (phase === "pre") {
    if (due && dayOfWeek(i.todayKey, now) === 1) return weekly;
    if (i.premarketReady) {
      return {
        key: "premarket", title: "Read today's plan before the open",
        body: "Your pre-market plan is ready: what to look for and what to avoid today.",
        cta: "Read today's plan", action: { kind: "link", href: "#premarket-plan" },
      };
    }
    return {
      key: "plan", title: "Plan your day before the open",
      body: "Run your checklist so today's trades are the ones you planned.",
      cta: "Open checklist", action: { kind: "link", href: routes.checklist },
    };
  }

  if (phase === "session") {
    return {
      key: "tilt", title: "Tilt check before your next trade",
      body: i.checklistToday
        ? "How are you feeling right now? Check your rules once more before you click."
        : "How are you feeling? Run your checklist so the next trade is a planned one.",
      cta: "Run the checklist", action: { kind: "link", href: routes.checklist },
    };
  }

  // After the session.
  if (today.completed) {
    if (due) return weekly;
    return {
      key: "closed-day", title: "Day closed. Nicely done.",
      body: "You journaled today. Rest, and come back fresh tomorrow.",
      cta: null, action: { kind: "none" },
    };
  }
  if (today.hadTrades || Number(today.tradeCount) > 0) {
    return {
      key: "reflect", title: "Reflect on today",
      body: "Thirty seconds on how you traded, while it's fresh.",
      cta: "Reflect now", action: { kind: "reflect" },
    };
  }
  return {
    key: "log-today", title: "Log today's trades",
    body: "Traded today? Log it while it's fresh. Sat out on purpose? That counts too.",
    cta: "Log a trade", action: { kind: "log" },
  };
}
