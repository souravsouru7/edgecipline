"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Trash2, X } from "lucide-react";
import { deleteMyAccount } from "@/services/api";
import { clearAuthToken } from "@/utils/auth";
import { removeChecklistRemindersFromPhone } from "@/services/checklistNotificationSync";
import { reportUserError } from "@/utils/userMessage";
import { revokeAppleSignIn, signOutFirebase } from "@/services/firebaseAuth";
import { isIOSNative } from "@/utils/platform";
import FocusTrap from "@/features/shared/components/FocusTrap";
import { PLAY_MANAGE_URL } from "@/features/premium/utils/subscriptionCard.mjs";

// In-app account deletion.
//
// Required by Google Play's User Data policy and Apple Guideline 5.1.1(v):
// an app that lets users create an account must let them delete it from
// inside the app. A "contact support to delete" link does not satisfy either
// policy, and neither does deactivation.
//
// The confirmation deliberately requires typing the full email rather than a
// single "are you sure" tap — this is unrecoverable, and the friction is the
// point. The server enforces the same check independently.

const C = {
  card: "var(--ec-surface)",
  navy: "var(--ec-text)",
  red: "var(--ec-loss)",
  redDark: "var(--ec-loss)",
  muted: "var(--ec-text-3)",
  secondary: "var(--ec-text-2)",
  border: "var(--ec-border)",
};

const WHAT_GETS_DELETED = [
  "Every trade, screenshot and uploaded image",
  "Your reflections, checklists, streaks and discipline history",
  "AI coach conversations and weekly reports",
  "Your profile, login and notification settings",
];

// Deleting the Edgecipline account does NOT cancel a Play agreement — Google
// keeps charging the Google account that bought it — so the dialog says so
// before the user confirms.
export default function DeleteAccountSection({ email, subscription = null, authProvider = null }) {
  // Apple-linked accounts on iOS must have their Sign in with Apple
  // authorisation revoked on deletion (Guideline 5.1.1(v)).
  const revokesApple = authProvider === "apple" && isIOSNative();
  const hasLivePlaySubscription =
    subscription?.provider === "google_play" && subscription?.status === "active";
  // Same for Apple: deleting the account does not stop Apple billing the Apple ID.
  const hasLiveAppStoreSubscription =
    subscription?.provider === "app_store" && subscription?.status === "active";
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const target = String(email || "").trim().toLowerCase();
  const matches = typed.trim().toLowerCase() === target && target.length > 0;

  // FocusTrap handles tab containment but not dismissal.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape" && !busy) {
        setOpen(false);
        setTyped("");
        setError("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy]);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setTyped("");
    setError("");
  };

  const handleDelete = async () => {
    if (!matches || busy) return;
    setBusy(true);
    setError("");

    try {
      // Before the account (and its Firebase user) is gone. Best-effort: a
      // cancelled Apple sheet or a revoke error must not block deletion, which
      // the store policies require to succeed regardless.
      if (revokesApple) {
        try {
          await revokeAppleSignIn();
        } catch (revokeErr) {
          console.warn("[DeleteAccount] Apple revoke skipped:", revokeErr?.message || revokeErr);
        }
      }

      await deleteMyAccount(typed.trim());

      // The account is gone server-side; clear every local trace before
      // leaving. Failures here must not block the redirect — the session is
      // already invalid, so stranding the user on a dead screen is worse.
      // clearAuthToken() clears memory synchronously and reports persistence
      // failure as `false` rather than rejecting, so this cannot throw — the
      // try/catch stays only so a future change to that contract cannot strand
      // the user on a dead screen.
      try { await removeChecklistRemindersFromPhone(); } catch { /* already signing out */ }
      try { await clearAuthToken(); } catch { /* already signing out */ }
      try { await signOutFirebase(); } catch { /* already signing out */ }

      router.replace("/login?deleted=1");
    } catch (err) {
      // The backend's own message is written for users; err.message is not —
      // it can be axios text such as "Request failed with status 500".
      const message = reportUserError(
        "account_delete_failed",
        err,
        "Could not delete your account. Please try again or contact support."
      );
      setError(message);
      setBusy(false);
    }
  };

  return (
    <>
      <style>{`
        .das-section { margin-top: 28px; }
        .das-title { margin: 0 0 8px 4px; font-size: 13px; font-weight: 700; color: ${C.red}; display: flex; align-items: center; gap: 6px; }
        .das-card { display: flex; align-items: center; gap: 16px; padding: 18px 20px; background: var(--ec-surface); border: 1px solid var(--ec-loss-soft); border-radius: 16px; }
        .das-text { flex: 1; min-width: 0; }
        .das-label { font-size: 15px; font-weight: 600; color: var(--ec-text); }
        .das-desc { margin-top: 2px; font-size: 13px; color: var(--ec-text-2); line-height: 1.5; }
        .das-btn { flex-shrink: 0; height: 44px; padding: 0 16px; border-radius: 10px; border: 1px solid var(--ec-loss); background: transparent; color: var(--ec-loss); font-size: 14px; font-weight: 600; font-family: inherit; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
        .das-btn:hover { background: var(--ec-loss-soft); }
        @media (max-width: 600px) {
          .das-card { flex-direction: column; align-items: stretch; padding: 16px; }
          .das-btn { width: 100%; }
        }
      `}</style>
      <section className="das-section">
        <h3 className="das-title">
          <AlertTriangle size={14} strokeWidth={2.4} /> Danger zone
        </h3>
        <div className="das-card">
          <div className="das-text">
            <div className="das-label">Delete account</div>
            <div className="das-desc">
              Permanently erases your journal and everything in it. This cannot be undone,
              and we cannot recover it for you afterwards.
            </div>
          </div>
          <button type="button" className="das-btn" onClick={() => setOpen(true)}>
            <Trash2 size={15} strokeWidth={2.2} />
            Delete account
          </button>
        </div>
      </section>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
          onClick={close}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10000,
            background: "var(--ec-overlay)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <FocusTrap active>
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: C.card,
                // Light dialog: keep native fields light inside the dark app.
                colorScheme: "light",
                borderRadius: 16,
                width: "100%",
                maxWidth: 440,
                padding: 22,
                boxShadow: "0 30px 80px rgba(0,0,0,0.3)",
                maxHeight: "90vh",
                overflowY: "auto",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 12,
                  marginBottom: 14,
                }}
              >
                <h2
                  id="delete-account-title"
                  style={{ fontSize: 18, fontWeight: 800, color: C.navy, margin: 0 }}
                >
                  Delete your account?
                </h2>
                <button
                  onClick={close}
                  aria-label="Cancel"
                  disabled={busy}
                  style={{
                    background: "none",
                    border: "none",
                    cursor: busy ? "not-allowed" : "pointer",
                    color: C.muted,
                    padding: 2,
                    lineHeight: 0,
                  }}
                >
                  <X size={18} />
                </button>
              </div>

              <div style={{ fontSize: 13, color: C.secondary, lineHeight: 1.6, marginBottom: 10 }}>
                This permanently removes:
              </div>
              <ul style={{ margin: "0 0 14px", paddingLeft: 18 }}>
                {WHAT_GETS_DELETED.map((item) => (
                  <li
                    key={item}
                    style={{ fontSize: 12.5, color: C.secondary, marginBottom: 5, lineHeight: 1.55 }}
                  >
                    {item}
                  </li>
                ))}
              </ul>

              <div
                style={{
                  background: "var(--ec-loss-soft)",
                  border: "1px solid var(--ec-loss-soft)",
                  borderRadius: 9,
                  padding: "10px 12px",
                  fontSize: 12,
                  color: C.redDark,
                  lineHeight: 1.55,
                  marginBottom: hasLivePlaySubscription ? 10 : 16,
                }}
              >
                This is immediate and permanent. There is no grace period and no way
                to restore your data.
              </div>

              {revokesApple && (
                <p style={{ fontSize: 12, color: "var(--ec-text-2)", lineHeight: 1.55, margin: "0 0 16px" }}>
                  You&apos;ll be asked to confirm with Apple once, so we can also disconnect
                  Sign in with Apple from Edgecipline.
                </p>
              )}

              {hasLivePlaySubscription && (
                <div
                  role="alert"
                  style={{
                    background: "var(--ec-warning-soft)",
                    border: "1px solid var(--ec-warning-soft)",
                    borderRadius: 9,
                    padding: "10px 12px",
                    fontSize: 12,
                    color: "var(--ec-warning)",
                    lineHeight: 1.55,
                    marginBottom: 16,
                  }}
                >
                  <strong>Your Google Play subscription will keep billing.</strong> Deleting
                  your account does not cancel it, and it cannot be restored to a new account.
                  Cancel it first in{" "}
                  <a
                    href={PLAY_MANAGE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--ec-warning)", fontWeight: 700, textDecoration: "underline" }}
                  >
                    Play Store › Subscriptions
                  </a>
                  .
                </div>
              )}

              {hasLiveAppStoreSubscription && (
                <div
                  role="alert"
                  style={{
                    background: "var(--ec-warning-soft)",
                    border: "1px solid var(--ec-warning-soft)",
                    borderRadius: 9,
                    padding: "10px 12px",
                    fontSize: 12,
                    color: "var(--ec-warning)",
                    lineHeight: 1.55,
                    marginBottom: 16,
                  }}
                >
                  <strong>Your App Store subscription will keep billing.</strong> Deleting
                  your account does not cancel it, and it cannot be restored to a new account.
                  Cancel it first in{" "}
                  <a
                    href="https://apps.apple.com/account/subscriptions"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--ec-warning)", fontWeight: 700, textDecoration: "underline" }}
                  >
                    Settings › Apple ID › Subscriptions
                  </a>
                  .
                </div>
              )}

              <label
                htmlFor="confirm-email"
                style={{
                  display: "block",
                  fontSize: 12,
                  fontWeight: 600,
                  color: C.navy,
                  marginBottom: 6,
                }}
              >
                Type <span style={{ fontFamily: "'JetBrains Mono',monospace" }}>{target}</span> to confirm
              </label>
              <input
                id="confirm-email"
                type="email"
                value={typed}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                disabled={busy}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="your email address"
                style={{
                  width: "100%",
                  padding: "11px 12px",
                  borderRadius: 9,
                  border: `1.5px solid ${matches ? C.red : C.border}`,
                  background: "var(--ec-surface)",
                  color: C.navy,
                  fontSize: 13,
                  fontFamily: "'JetBrains Mono',monospace",
                  outline: "none",
                  marginBottom: error ? 8 : 16,
                  boxSizing: "border-box",
                }}
              />

              {error && (
                <div style={{ fontSize: 12, color: C.red, marginBottom: 14, lineHeight: 1.5 }}>
                  {error}
                </div>
              )}

              <div style={{ display: "flex", gap: 9 }}>
                <button
                  onClick={close}
                  disabled={busy}
                  style={{
                    flex: 1,
                    padding: "11px",
                    borderRadius: 9,
                    border: `1px solid ${C.border}`,
                    background: "var(--ec-surface-2)",
                    color: C.navy,
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: busy ? "not-allowed" : "pointer",
                  }}
                >
                  Keep my account
                </button>
                <button
                  onClick={handleDelete}
                  disabled={!matches || busy}
                  style={{
                    flex: 1,
                    padding: "11px",
                    borderRadius: 9,
                    border: "none",
                    background: matches && !busy ? C.red : "var(--ec-loss-soft)",
                    color: "var(--ec-on-accent)",
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: matches && !busy ? "pointer" : "not-allowed",
                  }}
                >
                  {busy ? "Deleting..." : "Delete permanently"}
                </button>
              </div>
            </div>
          </FocusTrap>
        </div>
      )}
    </>
  );
}
