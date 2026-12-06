// Mentor Share view helpers (build-plan job 29). Pure, for `node --test`.

export const EXPIRY_CHOICES = [7, 30, 90];

const SYMBOL = { INR: "₹", USD: "$" };

export function money(value, currency) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  const n = Number(value);
  const abs = Math.abs(n).toLocaleString(currency === "USD" ? "en-US" : "en-IN", { maximumFractionDigits: 2 });
  return `${n < 0 ? "-" : ""}${SYMBOL[currency] || ""}${abs}`;
}

export function shortDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function marketLabel(market) {
  return market === "Indian_Market" ? "Indian market" : "Forex";
}

/** "Sourav's trading journal" */
export function journalTitle(name) {
  const n = String(name || "Trader").trim();
  return `${n}${/s$/i.test(n) ? "'" : "'s"} trading journal`;
}

export function linkStatusText(link, now = new Date()) {
  if (!link) return "";
  if (link.status === "revoked") return "Revoked";
  if (link.status === "expired" || new Date(link.expiresAt) <= now) return "Expired";
  const views = link.viewCount || 0;
  return `Active · ${views} view${views === 1 ? "" : "s"} · expires ${shortDate(link.expiresAt)}`;
}

/** Full link for the user to copy: this site's address on the web, the server's in the app. */
export function shareUrl(created, { origin = "", isNative = false } = {}) {
  if (!created) return "";
  if (!isNative && origin && /^https?:\/\//.test(origin)) return `${origin}${created.path}`;
  return created.url || created.path;
}

/** The token from /mentor?t=…, trimmed; empty when missing. */
export function readToken(search) {
  try {
    return new URLSearchParams(search || "").get("t")?.trim() || "";
  } catch {
    return "";
  }
}

/** API answers may come wrapped as { success, data }. */
export function unwrap(body) {
  return body && body.success === true && Object.prototype.hasOwnProperty.call(body, "data") ? body.data : body;
}
