"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Send, X } from "lucide-react";
import {
  getExpiredAdminUsers,
  sendAdminRenewalReminder,
  extendAdminUserPlanAtTier,
} from "@/services/adminApi";
import {
  Badge, Button, Card, EmptyState, ErrorState, Field, Input, ResponsiveModal, SegmentedControl, Select, Spinner,
} from "@/features/shared/components/ui";
import "./expiredUsers.css";

/* Admin › Expired users: people whose web plan has run out. Give more days at
   a chosen plan, or send a renewal reminder. */

const TIERS = [
  { value: "starter", label: "Starter" },
  { value: "pro", label: "Pro" },
  { value: "elite", label: "Elite" },
];
const TIER_LABEL = { free: "Free", starter: "Starter", pro: "Pro", elite: "Elite" };
const SOURCE_LABEL = { google_play: "Google Play", app_store: "App Store", trial: "a trial", razorpay: "the web" };
const DAY_PRESETS = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
];
const MAX_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

const fmtDate = (v) => (v ? new Date(v).toLocaleDateString(undefined, { dateStyle: "medium" }) : "—");

function daysOverdue(expiry) {
  const ms = Date.now() - new Date(expiry).getTime();
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / DAY_MS)) : null;
}

export default function ExpiredUsersPage() {
  const router = useRouter();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [remindingId, setRemindingId] = useState(null);

  const [extending, setExtending] = useState(null); // the user row
  const [days, setDays] = useState("30");
  const [tier, setTier] = useState("pro");
  const [daysError, setDaysError] = useState("");
  const [saving, setSaving] = useState(false);
  const daysRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const data = await getExpiredAdminUsers();
      if (!Array.isArray(data)) throw new Error("The server sent an unexpected answer.");
      setUsers(data);
      setLoadError("");
    } catch (err) {
      setLoadError(err.message || "Couldn't load expired users");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remind = async (user) => {
    setRemindingId(user._id);
    setError("");
    try {
      await sendAdminRenewalReminder(user._id);
      setSuccess(`Reminder sent to ${user.email}`);
    } catch (err) {
      setError(err.message || "The reminder didn't send. Try again.");
    } finally {
      setRemindingId(null);
    }
  };

  const openExtend = (user) => {
    setExtending(user);
    setDays("30");
    // Default to the plan they last paid for on the web; else Pro.
    setTier(TIERS.some((t) => t.value === user.lastPaidTier) ? user.lastPaidTier : "pro");
    setDaysError("");
  };

  const onExtend = async (e) => {
    e.preventDefault();
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > MAX_DAYS) {
      setDaysError(`Use a whole number from 1 to ${MAX_DAYS}`);
      daysRef.current?.focus();
      return;
    }
    setSaving(true);
    setError("");
    try {
      await extendAdminUserPlanAtTier(extending._id, n, tier);
      setSuccess(`${extending.name || extending.email} now has ${n} days of ${TIER_LABEL[tier]}`);
      setExtending(null);
      await load(); // they drop off this list once the web plan runs again
    } catch (err) {
      setDaysError(err.message || "That didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="xu">
      <header className="xu__bar">
        <Button
          variant="ghost"
          iconOnly
          aria-label="Back to dashboard"
          icon={<ArrowLeft size={20} />}
          onClick={() => router.push("/admin/dashboard")}
        />
        <div>
          <h1 className="xu__title">Expired users</h1>
          <p className="xu__sub">Web plans that have run out</p>
        </div>
      </header>

      <main className="xu__main">
        {error && (
          <p className="xu__alert" role="alert">
            {error}
            <Button variant="ghost" size="sm" iconOnly aria-label="Dismiss" icon={<X size={16} />} onClick={() => setError("")} />
          </p>
        )}
        {success && (
          <p className="xu__ok" role="status">
            {success}
            <Button variant="ghost" size="sm" iconOnly aria-label="Dismiss" icon={<X size={16} />} onClick={() => setSuccess("")} />
          </p>
        )}

        <Card>
          {loading ? (
            <Spinner />
          ) : loadError ? (
            <ErrorState title="Couldn't load expired users" body={loadError} onRetry={() => { setLoading(true); load(); }} />
          ) : users.length === 0 ? (
            <EmptyState title="No expired plans" body="Everyone with a web plan is still active." />
          ) : (
            <>
              <div className="xu__head">
                <h2>Lapsed web plans</h2>
                <span className="xu__count">{users.length} {users.length === 1 ? "person" : "people"}</span>
              </div>
              <div className="xu__table-wrap">
                <table className="xu__table">
                  <thead>
                    <tr>
                      <th scope="col">User</th>
                      <th scope="col">Expired</th>
                      <th scope="col">Last seen</th>
                      <th scope="col">Last plan</th>
                      <th scope="col">Now on</th>
                      <th scope="col"><span className="ec-sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => {
                      const overdue = daysOverdue(user.subscriptionExpiry);
                      // A lapsed web plan can sit beside a live store plan or trial.
                      const stillPaid = user.tier && user.tier !== "free";
                      return (
                        <tr key={user._id}>
                          <td>
                            <span className="xu__name">{user.name || "—"}</span>
                            <span className="xu__muted">{user.email}</span>
                          </td>
                          <td className="xu__nowrap">
                            {fmtDate(user.subscriptionExpiry)}
                            {overdue !== null && (
                              <span className="xu__muted">{overdue === 0 ? "Today" : `${overdue} ${overdue === 1 ? "day" : "days"} ago`}</span>
                            )}
                          </td>
                          <td className="xu__nowrap">{user.lastLogin ? fmtDate(user.lastLogin) : "Never"}</td>
                          <td>{user.lastPaidTier ? TIER_LABEL[user.lastPaidTier] : "—"}</td>
                          <td>
                            {stillPaid ? (
                              <>
                                <Badge tone="accent">{user.tierLabel || TIER_LABEL[user.tier]}</Badge>
                                {SOURCE_LABEL[user.tierSource] && (
                                  <span className="xu__muted">via {SOURCE_LABEL[user.tierSource]}</span>
                                )}
                              </>
                            ) : (
                              <Badge>Free</Badge>
                            )}
                          </td>
                          <td>
                            <div className="xu__actions">
                              <Button
                                size="sm"
                                variant="secondary"
                                aria-label={`Give more days to ${user.email}`}
                                onClick={() => openExtend(user)}
                              >
                                Extend access
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                icon={<Send size={14} />}
                                loading={remindingId === user._id}
                                aria-label={`Send renewal reminder to ${user.email}`}
                                onClick={() => remind(user)}
                              >
                                Send reminder
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </main>

      <ResponsiveModal
        open={Boolean(extending)}
        onClose={() => !saving && setExtending(null)}
        title={extending ? `Extend access for ${extending.name || extending.email}` : "Extend access"}
      >
        {extending && (
          <form className="xu__form" onSubmit={onExtend} noValidate>
            {extending.tier && extending.tier !== "free" && (
              <p className="xu__note">
                They already have {extending.tierLabel || TIER_LABEL[extending.tier]}
                {SOURCE_LABEL[extending.tierSource] ? ` via ${SOURCE_LABEL[extending.tierSource]}` : ""}. Days you add here are on the web plan.
              </p>
            )}
            <Field label="Plan" required hint="Same plan adds on; a higher plan starts now; a lower one waits until the current one ends.">
              <Select value={tier} onChange={(e) => setTier(e.target.value)}>
                {TIERS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </Field>
            <SegmentedControl label="Quick pick" options={DAY_PRESETS} value={days} onChange={(v) => { setDays(v); setDaysError(""); }} />
            <Field label="Days" required error={daysError} hint={`1 to ${MAX_DAYS}`}>
              <Input
                ref={daysRef}
                mono
                type="number"
                inputMode="decimal"
                min="1"
                max={MAX_DAYS}
                step="1"
                value={days}
                onChange={(e) => { setDays(e.target.value); setDaysError(""); }}
              />
            </Field>
            <div className="xu__form-actions">
              <Button type="submit" loading={saving}>Give {TIER_LABEL[tier]} access</Button>
              <Button variant="secondary" disabled={saving} onClick={() => setExtending(null)}>Cancel</Button>
            </div>
          </form>
        )}
      </ResponsiveModal>
    </div>
  );
}
