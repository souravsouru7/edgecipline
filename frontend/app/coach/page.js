"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Sparkles, Plus, Trash2, MessageSquare } from "lucide-react";
import ErrorBoundary from "@/components/ErrorBoundary";
import PageHeader from "@/features/shared/components/PageHeader";
import { useToast } from "@/features/shared/components/ui/Toast";
import { Button, ErrorState, FeatureGuide, FeatureHint, ResponsiveModal } from "@/features/shared/components/ui";
import { reportUserError } from "@/utils/userMessage";
import { registerDismissable } from "@/utils/backNavigation";
import { plainLine } from "@/features/coach-chat/lib/plainWords.mjs";
import CoachChat from "@/features/coach-chat/components/CoachChat";
import CoachQuotaPill from "@/features/coach-chat/components/CoachQuotaPill";
import {
  useCoachConversations,
  useCoachQuota,
  useCreateConversation,
  useDeleteConversation,
} from "@/features/coach-chat/hooks/useCoach";

const MOBILE_QUERY = "(max-width: 820px)";

function useIsMobile() {
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia(MOBILE_QUERY);
    const sync = () => setMobile(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);
  return mobile;
}

// "now", "5m", "3h", "Yesterday", "Mon", "12 Oct": the row only needs a hint
// of recency, the way messaging apps show it.
function relativeTime(value) {
  if (!value) return "";
  const date = new Date(value);
  const ms = Date.now() - date.getTime();
  if (Number.isNaN(ms)) return "";
  const min = Math.floor(ms / 60000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return date.toLocaleDateString("en-IN", { weekday: "short" });
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

// While the full-screen chat is open on a phone:
//  - Android back / Escape returns to the list. /coach is not a root tab, so
//    without this the back press navigated away from Coach entirely.
//  - The page behind is scroll-locked so swipes don't bleed through.
//  - The layer tracks window.visualViewport. Capacitor shrinks the body for
//    the keyboard (KeyboardResize.Body), but iOS Safari does not, and 100dvh
//    there would leave the composer under the keyboard.
function useMobileChatLayer(active, onBack) {
  const [viewport, setViewport] = useState(null);

  useEffect(() => {
    // A stale viewport from a previous open is harmless: the caller only
    // applies it while the layer is active.
    if (!active || typeof window === "undefined") return undefined;
    const vv = window.visualViewport;
    const html = document.documentElement;
    const body = document.body;
    const prev = { html: html.style.overflow, body: body.style.overflow };
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";

    const sync = () => {
      if (vv) setViewport({ height: Math.round(vv.height), top: Math.round(vv.offsetTop) });
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") onBack();
    };
    sync();
    vv?.addEventListener("resize", sync);
    vv?.addEventListener("scroll", sync);
    window.addEventListener("keydown", onKeyDown);
    const unregister = registerDismissable(onBack);

    return () => {
      html.style.overflow = prev.html;
      body.style.overflow = prev.body;
      vv?.removeEventListener("resize", sync);
      vv?.removeEventListener("scroll", sync);
      window.removeEventListener("keydown", onKeyDown);
      unregister();
    };
  }, [active, onBack]);

  return viewport;
}

function Page() {
  const { addToast } = useToast();
  const conversationsQuery = useCoachConversations();
  const quotaQuery = useCoachQuota();
  const createConversation = useCreateConversation();
  const deleteConversation = useDeleteConversation();
  const [selectedId, setSelectedId] = useState(null);
  // Master-detail. Below 820px only one pane shows at a time, and the chat
  // pane goes full screen over the tab bar like any messaging app.
  const [mobilePane, setMobilePane] = useState("list");
  const isMobile = useIsMobile();

  const conversations = useMemo(
    () => conversationsQuery.data?.conversations || [],
    [conversationsQuery.data?.conversations]
  );

  const activeId = useMemo(() => {
    if (selectedId) return selectedId;
    return conversations[0]?._id || null;
  }, [selectedId, conversations]);

  // /coach?ask=<question>: Home's "Today's plan" rows link here with a
  // question built from the trader's numbers. Start a fresh conversation and
  // put the question in the composer: the user reviews it and taps send, so
  // nothing spends coach quota on their behalf. The param is stripped straight
  // away so a refresh or back press never opens a second conversation.
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const askHandled = useRef(false);
  const [askDraft, setAskDraft] = useState(null);
  useEffect(() => {
    if (askHandled.current) return;
    const raw = searchParams?.get("ask");
    if (raw === null || raw === undefined) return;
    askHandled.current = true;
    router.replace(pathname || "/coach");
    const text = String(raw).trim().slice(0, 200);
    if (!text) return;
    (async () => {
      try {
        const result = await createConversation.mutateAsync({
          anchor: { kind: "dashboard", label: "Today's plan" },
          market: "any",
        });
        const id = result?.conversation?._id;
        if (!id) return;
        setAskDraft({ id, text });
        setSelectedId(id);
        setMobilePane("chat");
      } catch (err) {
        addToast(
          reportUserError("coach_conversation_create_failed", err, "We couldn't start a conversation. Please try again."),
          "error"
        );
      }
    })();
  }, [searchParams, router, pathname, createConversation, addToast]);

  const backToList = useCallback(() => setMobilePane("list"), []);
  const chatOpenOnMobile = isMobile && mobilePane === "chat" && Boolean(activeId);
  const viewport = useMobileChatLayer(chatOpenOnMobile, backToList);

  const openConversation = (id) => {
    setSelectedId(id);
    setMobilePane("chat");
  };

  const handleNew = async () => {
    try {
      const result = await createConversation.mutateAsync({
        anchor: { kind: "dashboard", label: "New coach session" },
        market: "any",
      });
      openConversation(result.conversation._id);
    } catch (err) {
      addToast(
        reportUserError("coach_conversation_create_failed", err, "We couldn't start a conversation. Please try again."),
        "error"
      );
    }
  };

  // Conversation awaiting delete confirmation: { id, title } or null.
  const [pendingDelete, setPendingDelete] = useState(null);
  const deleting = deleteConversation.isPending;
  const closeDelete = useCallback(() => {
    if (!deleting) setPendingDelete(null);
  }, [deleting]);

  const confirmDelete = async () => {
    const id = pendingDelete?.id;
    if (!id) return;
    try {
      await deleteConversation.mutateAsync(id);
    } catch (err) {
      setPendingDelete(null);
      // Previously unhandled: a failed delete rejected into nothing, so the row
      // stayed and the user was told neither that it failed nor why.
      addToast(
        reportUserError("coach_conversation_delete_failed", err, "We couldn't delete this conversation. Please try again."),
        "error"
      );
      return;
    }
    setPendingDelete(null);
    if (selectedId === id) {
      setSelectedId(null);
      setMobilePane("list");
    }
  };

  const layerStyle = chatOpenOnMobile && viewport
    ? { top: viewport.top, height: viewport.height }
    : undefined;

  return (
    <div className="ec-app ec-home">
      <PageHeader themed showMarketSwitcher={false} title="Coach" />
      <main className="coach-grid" data-pane={mobilePane}>
        <aside className="coach-list">
          <div className="coach-list-head">
            <div className="coach-list-heading">
              <div className="coach-eyebrow">Coach</div>
              <h1>Conversations<FeatureGuide id="coach" /></h1>
              <FeatureHint id="coach" />
            </div>
            <CoachQuotaPill quota={quotaQuery.data?.quota} />
          </div>

          <Button
            block
            onClick={handleNew}
            loading={createConversation.isPending}
            className="coach-new"
            icon={<Plus size={16} strokeWidth={2.6} aria-hidden />}
          >
            New conversation
          </Button>

          {conversationsQuery.isLoading && (
            <div className="coach-skeletons" aria-hidden>
              <div /><div /><div />
            </div>
          )}

          {!conversationsQuery.isLoading && conversations.length === 0 && (
            <div className="coach-empty-list">
              <Sparkles size={22} color="var(--ec-accent)" />
              <strong>Your coach is ready</strong>
              <span>It already knows your recent trades, reflections and weekly report. Start with any question.</span>
            </div>
          )}

          <ul className="coach-rows">
            {conversations.map((c) => {
              const active = c._id === activeId;
              const when = relativeTime(c.lastMessageAt || c.updatedAt || c.createdAt);
              return (
                /* Row and delete are siblings, not nested buttons — a <button>
                   inside role="button" is invalid and confuses screen readers. */
                <li key={c._id} className={`coach-item${active ? " is-active" : ""}`}>
                  <button
                    type="button"
                    onClick={() => openConversation(c._id)}
                    aria-current={active ? "true" : undefined}
                    className="coach-row"
                  >
                    <span className="coach-row-icon" aria-hidden>
                      <MessageSquare size={16} />
                    </span>
                    <span className="coach-row-text">
                      <span className="coach-row-top">
                        <span className="coach-title">{c.title || "Coach session"}</span>
                        {when && <span className="coach-time">{when}</span>}
                      </span>
                      <span className="coach-preview">{plainLine(c.lastMessagePreview) || "No messages yet"}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDelete({ id: c._id, title: c.title })}
                    aria-label={`Delete conversation: ${c.title || "Coach session"}`}
                    className="coach-del"
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        <section
          className={`coach-detail${chatOpenOnMobile ? " is-fullscreen" : ""}`}
          style={layerStyle}
          aria-label="Coach chat"
        >
          {activeId ? (
            <CoachChat
              // Remount when a ?ask= question lands so the composer picks it up.
              key={askDraft?.id === activeId ? `${activeId}:ask` : activeId}
              mode="inline"
              open
              conversationId={activeId}
              defaultPrompt={askDraft?.id === activeId ? askDraft.text : ""}
              anchor={{ kind: "dashboard" }}
              onBack={isMobile ? backToList : undefined}
            />
          ) : (
            <div className="coach-welcome">
              <span className="coach-welcome-badge"><Sparkles size={26} /></span>
              <h2>Ask your coach anything.</h2>
              <p>
                Every reply is grounded in your recent trades, your reflections, your discipline streak, and your most recent weekly report.
                Nothing generic.
              </p>
              <Button onClick={handleNew} loading={createConversation.isPending} className="coach-welcome-cta">
                Start a conversation
              </Button>
              <Link href="/intelligence" className="coach-welcome-link">
                Or browse insights first →
              </Link>
            </div>
          )}
        </section>
      </main>

      <ResponsiveModal open={Boolean(pendingDelete)} onClose={closeDelete} title="Delete conversation?" width={420}>
        <p className="ec-journal__confirm">
          <strong>{pendingDelete?.title || "This conversation"}</strong> and all its messages will be permanently deleted. This can&apos;t be undone.
        </p>
        <div className="ec-journal__confirm-actions">
          <Button variant="secondary" onClick={closeDelete} disabled={deleting}>Cancel</Button>
          <Button variant="danger" onClick={confirmDelete} loading={deleting}>Delete</Button>
        </div>
      </ResponsiveModal>

      <style jsx global>{`
        .coach-grid {
          flex: 1;
          max-width: 1100px;
          width: 100%;
          margin: 0 auto;
          padding: 20px 16px 40px;
          box-sizing: border-box;
          display: grid;
          grid-template-columns: minmax(260px, 300px) minmax(0, 1fr);
          gap: 16px;
        }

        .coach-list {
          background: var(--ec-surface);
          border: 1px solid var(--ec-border);
          border-radius: 14px;
          padding: 14px;
          height: fit-content;
          min-width: 0;
          overflow: hidden;
        }
        .coach-list-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 12px;
        }
        .coach-eyebrow {
          font-size: 12px;
          color: var(--ec-text-3);
          font-weight: 700;
        }
        .coach-list-heading h1 { margin: 2px 0 0; font-size: 16px; font-weight: 800; color: var(--ec-text); }

        .coach-new { margin-bottom: 12px; min-height: 44px; }

        .coach-skeletons { display: grid; gap: 8px; }
        .coach-skeletons div {
          height: 64px;
          border-radius: 12px;
          background: var(--ec-border);
          animation: coachpulse 1.2s ease-in-out infinite;
        }
        @keyframes coachpulse { 50% { opacity: 0.55; } }

        .coach-empty-list {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 6px;
          padding: 22px 14px;
          text-align: center;
          border: 1px dashed var(--ec-border-strong);
          border-radius: 12px;
          color: var(--ec-text-2);
          font-size: 14px;
          line-height: 1.55;
        }
        .coach-empty-list strong { color: var(--ec-text); font-size: 14px; }

        .coach-rows { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; min-width: 0; }
        .coach-item {
          display: flex;
          align-items: stretch;
          min-width: 0;
          overflow: hidden;
          border: 1px solid var(--ec-border);
          border-radius: 12px;
          background: var(--ec-surface);
        }
        .coach-item.is-active {
          border-color: var(--ec-accent-soft);
          background: var(--ec-accent-soft);
        }

        /* Conversation row: fills the card, leaves the delete button its own
           hit area beside it rather than nested inside. */
        .coach-row {
          flex: 1;
          min-width: 0;
          min-height: 64px;
          display: flex;
          gap: 10px;
          align-items: center;
          text-align: left;
          padding: 10px 6px 10px 12px;
          background: none;
          border: none;
          font: inherit;
          color: inherit;
          cursor: pointer;
          touch-action: manipulation;
          -webkit-tap-highlight-color: transparent;
        }
        .coach-row:active { background: var(--ec-surface-2); }
        .coach-row-icon {
          width: 36px;
          height: 36px;
          border-radius: 11px;
          display: grid;
          place-items: center;
          flex-shrink: 0;
          background: var(--ec-surface-2);
          color: var(--ec-text-3);
        }
        .coach-item.is-active .coach-row-icon { background: var(--ec-accent-soft); color: var(--ec-accent-text); }
        .coach-row-text { min-width: 0; flex: 1; display: block; }
        .coach-row-top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
        .coach-title {
          flex: 1;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 14px;
          font-weight: 800;
          color: var(--ec-text);
          line-height: 1.35;
        }
        .coach-time { flex-shrink: 0; font-size: 12px; color: var(--ec-text-3); font-weight: 600; }
        .coach-preview {
          display: block;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 12px;
          color: var(--ec-text-2);
          margin-top: 3px;
          line-height: 1.45;
        }

        /* Was a 12px icon in 4px padding — a 20x20 target sitting directly on
           top of the row, so a mis-tap deleted the conversation. */
        .coach-del {
          width: 46px;
          align-self: stretch;
          display: grid;
          place-items: center;
          flex-shrink: 0;
          background: none;
          border: none;
          color: var(--ec-text-3);
          opacity: 0.7;
          cursor: pointer;
          touch-action: manipulation;
          -webkit-tap-highlight-color: transparent;
        }
        .coach-del:hover { opacity: 1; }
        .coach-del:active { background: var(--ec-surface-2); color: var(--ec-loss); opacity: 1; }

        .coach-detail {
          min-height: 540px;
          height: calc(100dvh - 160px);
          min-width: 0;
          display: flex;
          flex-direction: column;
        }
        /* Tablets: header, search row and bottom menu all take height, and the
           message box must stay above the menu. */
        @media (min-width: 821px) and (max-width: 1023px) {
          .coach-detail {
            min-height: 420px;
            height: calc(100dvh - 226px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
          }
        }

        .coach-welcome {
          flex: 1;
          min-height: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          border: 1px dashed var(--ec-border-strong);
          border-radius: 14px;
          background: var(--ec-surface-2);
          color: var(--ec-text-2);
          padding: 24px;
          text-align: center;
        }
        .coach-welcome-badge {
          display: grid;
          place-items: center;
          width: 56px;
          height: 56px;
          border-radius: 18px;
          background: var(--ec-accent-soft);
          color: var(--ec-accent-text);
        }
        .coach-welcome h2 { margin: 14px 0 6px; font-size: 20px; font-weight: 700; color: var(--ec-text); }
        .coach-welcome p { margin: 0; font-size: 14px; line-height: 1.6; max-width: 440px; }
        .coach-welcome-cta { margin-top: 16px; }
        .coach-welcome-link {
          display: inline-flex;
          align-items: center;
          min-height: 44px;
          font-size: 14px;
          color: var(--ec-accent-text);
          font-weight: 700;
          text-decoration: none;
        }

        @media (max-width: 820px) {
          .coach-grid {
            grid-template-columns: 1fr;
            padding: 12px 12px 16px;
          }

          /* One pane at a time. Both panes stacked meant scrolling past the
             whole list to reach the composer. */
          .coach-grid[data-pane="list"] .coach-detail { display: none; }
          .coach-grid[data-pane="chat"] .coach-list { display: none; }

          /* The page header already says "Coach". */
          .coach-eyebrow { display: none; }
          .coach-list { padding: 14px 12px; border-radius: 16px; }
          .coach-list-heading h1 { font-size: 20px; margin: 0; }
          .coach-new { min-height: 48px; }
          .coach-row { min-height: 68px; }
          .coach-title { font-size: 16px; }
          .coach-preview { font-size: 14px; }

          .coach-detail {
            height: auto;
            min-height: calc(100dvh - 220px);
          }

          /* Full-screen chat: covers the app header and the tab bar, like
             WhatsApp / ChatGPT. top/height come from visualViewport inline
             so the composer rides on top of the keyboard. */
          .coach-detail.is-fullscreen {
            position: fixed;
            left: 0;
            right: 0;
            top: 0;
            height: 100dvh;
            min-height: 0;
            z-index: 1050;
            background: var(--ec-surface);
            animation: coachslide 0.22s cubic-bezier(0.2, 0.8, 0.2, 1);
          }
          .coach-detail.is-fullscreen .coach-inline-shell {
            border: none;
            border-radius: 0;
            box-shadow: none;
          }
          .coach-detail.is-fullscreen .cc-header {
            padding-top: calc(10px + env(safe-area-inset-top, 0px));
          }
          .coach-detail.is-fullscreen .cc-footer {
            padding-bottom: env(safe-area-inset-bottom, 0px);
          }
        }

        @keyframes coachslide {
          from { transform: translateX(24px); opacity: 0; }
          to { transform: none; opacity: 1; }
        }
        @media (prefers-reduced-motion: reduce) {
          .coach-detail.is-fullscreen, .coach-skeletons div { animation: none; }
        }
      `}</style>
    </div>
  );
}

export default function CoachPage() {
  return (
    <ErrorBoundary fallback={<ErrorState title="Coach didn't load" body="Please refresh the page to try again." />}>
      <Suspense><Page /></Suspense>
    </ErrorBoundary>
  );
}
