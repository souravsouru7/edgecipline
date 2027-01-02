"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { X, ArrowUp, Sparkles, Square, RefreshCw, ChevronLeft, ArrowDown, CloudOff, WifiOff } from "lucide-react";
import { tapLight } from "@/utils/haptics";
import { RETRYABLE_CODES } from "@/features/coach-chat/lib/coachRetry.mjs";
import CoachMessage from "./CoachMessage";
import CoachQuickPrompts from "./CoachQuickPrompts";
import CoachQuotaPill from "./CoachQuotaPill";
import { coachLimitCopy } from "@/features/premium/utils/upgradePrompts.mjs";
import { isOutOfQuestions, paidLimitLine } from "@/features/coach-chat/lib/coachLimit.mjs";
import { SidePanel } from "@/features/shared/components/ui";
import "./coachChat.css";
import {
  useCoachConversation,
  useCoachQuota,
  useCoachStream,
  useQuickPrompts,
  useRefreshCoachContext,
} from "@/features/coach-chat/hooks/useCoach";
import LockedFeature from "@/features/premium/components/LockedFeature";

// The main chat surface. Used both as a modal/sheet (`mode="modal"`) anchored
// to something the user clicked ("Ask Coach about this insight"), and as an
// inline panel on the dedicated /coach page (`mode="inline"`).
//
// When `conversationId` is provided we open an existing thread; otherwise the
// first send call creates a new conversation server-side using the supplied
// `anchor` (insight, trade, reflection, etc.).
// A failure that happened in this session carries everything a retry needs on
// the message itself. One loaded from the server after a reopen doesn't, so
// rebuild it: the question to re-ask is the user turn right above the failed
// reply, and the code is the prefix we persist in `error`.

function withRetryContext(messages) {
  if (!messages?.some((m) => m.status === "error" && !m.retryPrompt)) return messages;
  let lastUser = null;
  return messages.map((m) => {
    if (m.role === "user") {
      lastUser = m;
      return m;
    }
    if (m.status !== "error" || m.retryPrompt || !lastUser) return m;
    const code = String(m.error || "").split(":")[0].trim() || "COACH_STREAM_ERROR";
    return {
      ...m,
      errorCode: code,
      retryable: RETRYABLE_CODES.includes(code),
      retryPrompt: lastUser.content,
      retryUserMessageId: lastUser._id,
    };
  });
}

// Phones and tablets: no physical keyboard, so Enter inserts a newline (the
// send button sends) and we never pop the keyboard open uninvited.
function useCoarsePointer() {
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(pointer: coarse)");
    const sync = () => setCoarse(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);
  return coarse;
}

const MAX_CHARS = 1200;
// Show the counter once the trader gets near the limit, not before.
const COUNTER_FROM = 1000;

// How close to the bottom (px) still counts as "reading the latest message".
const STICK_THRESHOLD = 120;
const MAX_INPUT_HEIGHT = 132; // ~5 lines at 16px

export default function CoachChat({
  open = true,
  onClose,
  mode = "modal",
  conversationId,
  anchor,
  market,
  defaultPrompt = "",
  title,
  onBack,
}) {
  const isModal = mode === "modal";
  const inputRef = useRef(null);
  const scrollerRef = useRef(null);
  const stickRef = useRef(true);
  const [draft, setDraft] = useState(defaultPrompt || "");
  // Updated only from scroll events; drives the "jump to latest" pill.
  const [atBottom, setAtBottom] = useState(true);
  const coarse = useCoarsePointer();

  const quotaQuery = useCoachQuota();
  const promptsQuery = useQuickPrompts(anchor?.kind || "freeform");
  const existing = useCoachConversation(conversationId);
  const refreshContextMutation = useRefreshCoachContext();

  const initial = existing.data || null;
  const stream = useCoachStream(initial);

  // Autofocus only with a mouse/trackpad. On a phone it threw the keyboard
  // over the conversation the moment it opened.
  useEffect(() => {
    if (!open || !inputRef.current) return;
    if (window.matchMedia?.("(pointer: coarse)").matches) return;
    inputRef.current.focus();
  }, [open]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    stickRef.current = true;
  }, []);

  const onScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD;
    stickRef.current = nearBottom;
    setAtBottom(nearBottom);
  };

  // Follow the reply while it streams in, but only if the reader is already
  // at the bottom. Someone who scrolled up to re-read is not yanked down;
  // they get a "New reply" pill instead.
  const lastContent = stream.messages[stream.messages.length - 1]?.content || "";
  useLayoutEffect(() => {
    if (stickRef.current) scrollToBottom();
  }, [stream.messages.length, lastContent.length, stream.streaming, scrollToBottom]);

  // A different thread always opens at its latest message.
  useEffect(() => {
    stickRef.current = true;
  }, [conversationId]);

  // Stay pinned when the scroller itself changes size: the chat mounting
  // while hidden (display:none on the phone list view, where scrollTo is a
  // no-op) and then being shown, or the keyboard opening and shrinking it.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => {
      if (stickRef.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const showJump = !atBottom && stream.messages.length > 0;

  // Grow with the text up to ~5 lines, then scroll inside.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT_HEIGHT)}px`;
  }, [draft, open]);

  // The server pins a thread's market on its first reply, so prefer what it
  // resolved over the prop the surface opened us with.
  const activeMarket = stream.conversation?.conversation?.market
    || initial?.conversation?.market
    || market;
  // One source for the count: the shared cache, which every streamed reply
  // and limit error also writes. (The stream's own copy went stale after a
  // limit error, so the header said "1/40" while the page said "0/40".)
  const quota = quotaQuery.data?.quota || stream.quota || null;
  // Free weekly or paid daily/monthly: either way there is nothing to send.
  const exhausted = isOutOfQuestions(quota);
  const paidLine = paidLimitLine(quota);

  // Back online: drop the "you're offline" line so the trader can just send.
  const { clearError } = stream;
  const offlineError = stream.error?.code === "COACH_OFFLINE";
  useEffect(() => {
    if (!offlineError || typeof window === "undefined") return undefined;
    window.addEventListener("online", clearError);
    return () => window.removeEventListener("online", clearError);
  }, [offlineError, clearError]);

  const handleSend = async (textOverride) => {
    const value = (textOverride ?? draft).trim();
    if (!value || stream.streaming || exhausted) return;
    if (textOverride === undefined) setDraft("");
    stickRef.current = true;
    tapLight();
    const sent = await stream.send({
      conversationId: stream.conversation?.conversation?._id || conversationId,
      content: value,
      anchor,
      market,
    });
    // Offline, or the thread couldn't be created: nothing reached the thread,
    // so give the typed question back instead of losing it.
    if (sent === false && textOverride === undefined) setDraft((current) => current || value);
  };

  if (!open) return null;

  // Home and free chats are just "Coach": their anchor label ("Home") and the
  // server's placeholder title say nothing. A thread with a real title, or a
  // chat about a specific trade / insight, keeps its name.
  const generalChat = !anchor?.kind || ["freeform", "dashboard"].includes(anchor.kind);
  const threadTitle = stream.conversation?.conversation?.title || initial?.conversation?.title || "";
  const placeholderTitle = !threadTitle || threadTitle === "New coach session" || threadTitle === anchor?.label;
  const headerTitle = title
    || (!placeholderTitle ? threadTitle : null)
    || (generalChat ? "Coach" : anchor?.label)
    || "Coach";
  const empty = stream.messages.length === 0;
  const starterPrompts = promptsQuery.data?.prompts || [];

  const Container = isModal ? ModalShell : InlineShell;

  return (
    <Container onClose={onClose} open={open}>
      <header className={`cc-header${isModal ? " cc-header-modal" : ""}`}>
        {onBack && (
          <button type="button" className="cc-icon cc-back" aria-label="Back to conversations" onClick={onBack}>
            <ChevronLeft size={22} strokeWidth={2.4} />
          </button>
        )}
        <span className="cc-badge" aria-hidden>
          <Sparkles size={14} />
        </span>
        <div className="cc-titles">
          <div className="cc-title">{headerTitle}</div>
          {anchor?.kind && !["freeform", "dashboard"].includes(anchor.kind) ? (
            <div className="cc-sub">
              Anchored to {anchor.kind}{anchor.label ? ` · ${anchor.label}` : ""}
            </div>
          ) : (
            <div className={`cc-sub${quota ? " has-quota" : ""}`}>
              <span className="cc-sub-default">Knows your trades &amp; reflections</span>
              {quota && (
                // Phones: the pill squeezed the title to "Why do I…", so the
                // quota moves into this line instead.
                <span className="cc-sub-quota">
                  {quota.premium
                    ? (quota.daily
                      ? `${quota.tierLabel || "Your plan"} · ${quota.daily.remaining} of ${quota.daily.limit} questions left today`
                      : quota.tierLabel || "Paid plan")
                    : `${quota.remaining} of ${quota.limit} free questions left this week`}
                </span>
              )}
            </div>
          )}
        </div>
        <span className="cc-quota-pill"><CoachQuotaPill quota={quota} /></span>
        <button
          type="button"
          title="Refresh what Coach knows"
          aria-label="Refresh what Coach knows"
          onClick={() => refreshContextMutation.mutate(activeMarket)}
          disabled={refreshContextMutation.isPending}
          className="cc-icon"
        >
          <RefreshCw size={16} className={refreshContextMutation.isPending ? "spin" : undefined} />
        </button>
        {isModal && (
          // Solid, 40px, own background: the previous ghost button was 32px
          // with no fill, which on a phone read as decoration and was easy
          // to miss with a thumb.
          <button type="button" aria-label="Close" onClick={onClose} className="cc-icon cc-close">
            <X size={18} strokeWidth={2.4} />
          </button>
        )}
      </header>

      <div className="cc-body">
      <div ref={scrollerRef} onScroll={onScroll} className="cc-scroller">
        {empty && (
          <EmptyState
            anchor={anchor}
            prompts={starterPrompts}
            onSelect={(p) => handleSend(p.prompt)}
            disabled={stream.streaming || exhausted}
          />
        )}
        {withRetryContext(stream.messages).map((m) => (
          <CoachMessage
            key={m._id}
            message={m}
            streaming={stream.streaming}
            onRetry={stream.retry}
          />
        ))}
        {/* The failure is stated once, inside the assistant bubble that failed.
            A centered banner here repeated the same sentence directly under it.
            The one case with no bubble to carry it is a send that never
            started, so that alone still needs a line of its own. */}
        {stream.error
          && !coachLimitCopy(stream.error)
          && !stream.messages.some((m) => m.status === "error") && (
          <div className="cc-notice" role="alert">
            {offlineError ? <WifiOff size={16} aria-hidden /> : <CloudOff size={16} aria-hidden />}
            <span>{stream.error.message}</span>
          </div>
        )}
      </div>
      {showJump && (
        <button type="button" className="cc-jump" onClick={() => scrollToBottom(true)}>
          <ArrowDown size={14} /> {stream.streaming ? "New reply" : "Latest"}
        </button>
      )}
      </div>

      <footer className="cc-footer">
        {/* Suggestions live in the empty state as cards; once the chat has
            started they would only push the composer up. */}

        {/* Upgrade offer only when the server named a higher plan (none for Elite). */}
        {coachLimitCopy(stream.error)?.cta && !(exhausted && !quota?.premium) && (
          <CoachLimitBanner copy={coachLimitCopy(stream.error)} />
        )}
        {exhausted && paidLine && <p className="cc-limit" role="status">{paidLine}</p>}
        {exhausted ? (
          !quota?.premium && <QuotaExhaustedBanner quota={quota} />
        ) : (
          <form
            className="cc-composer"
            onSubmit={(event) => { event.preventDefault(); handleSend(); }}
          >
            <div className="cc-field">
              <textarea
                ref={inputRef}
                value={draft}
                onChange={(event) => setDraft(event.target.value.slice(0, MAX_CHARS))}
                maxLength={MAX_CHARS}
                aria-describedby={draft.length >= COUNTER_FROM ? "cc-count" : undefined}
                onKeyDown={(event) => {
                  // Desktop: Enter sends, Shift+Enter is a newline. Touch:
                  // Enter is a newline and the button sends, as in every
                  // messaging app, so a stray Return cannot fire a question
                  // that counts against the free quota.
                  if (!coarse && event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Ask your coach…"
                aria-label="Message your coach"
                rows={1}
                enterKeyHint={coarse ? "enter" : "send"}
                // Stays enabled while the coach replies: disabling it closed
                // the phone keyboard and blocked typing the next question.
                // handleSend already refuses to send mid-reply.
                className="cc-input"
              />
              {stream.streaming ? (
                <button
                  type="button"
                  aria-label="Stop reply"
                  title="Stop reply"
                  onClick={stream.stop}
                  className="cc-send cc-stop"
                >
                  <Square size={14} fill="currentColor" strokeWidth={0} aria-hidden />
                </button>
              ) : (
                <button
                  type="submit"
                  aria-label="Send"
                  disabled={!draft.trim()}
                  className="cc-send"
                >
                  <ArrowUp size={18} strokeWidth={2.6} aria-hidden />
                </button>
              )}
            </div>
            {!coarse && draft.length < COUNTER_FROM && (
              <div className="cc-hint" aria-hidden="true">Enter to send · Shift + Enter for a new line</div>
            )}
            {draft.length >= COUNTER_FROM && (
              <div id="cc-count" className="cc-count" aria-live="polite">
                {draft.length} / {MAX_CHARS}
                {draft.length >= MAX_CHARS ? " — that's the limit. Shorter questions get sharper answers." : ""}
              </div>
            )}
          </form>
        )}
      </footer>

      <style jsx>{`
        @keyframes spinkey { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        :global(.spin) { animation: spinkey 0.9s linear infinite; }

        .cc-notice {
          display: flex;
          align-items: flex-start;
          justify-content: center;
          gap: var(--ec-s-2);
          padding: var(--ec-s-3) var(--ec-s-4);
          border: 1px solid var(--ec-border);
          border-radius: var(--ec-r-md);
          background: var(--ec-surface-2);
          color: var(--ec-text-2);
          font-size: 14px;
          line-height: 1.5;
        }
        .cc-notice :global(svg) { flex-shrink: 0; margin-top: 2px; color: var(--ec-text-3); }
        .cc-limit {
          margin: 0;
          padding: 12px 16px;
          font-size: 14px;
          line-height: 1.5;
          color: var(--ec-text-2);
          text-align: center;
        }
        .cc-hint {
          margin-top: var(--ec-s-1);
          padding: 0 var(--ec-s-1);
          font-size: 12px;
          color: var(--ec-text-3);
        }
        .cc-count {
          margin-top: var(--ec-s-1);
          padding: 0 var(--ec-s-1);
          font-size: 12px;
          color: var(--ec-text-3);
          text-align: right;
        }

        .cc-header {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 12px 10px 12px 16px;
          border-bottom: 1px solid var(--ec-border);
          background: var(--ec-surface);
          flex-shrink: 0;
          min-width: 0;
        }
        .cc-header-modal { padding: 6px 12px 12px 16px; }
        .cc-badge {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 32px;
          height: 32px;
          border-radius: 10px;
          background: var(--ec-accent-soft);
          color: var(--ec-accent-text);
          flex-shrink: 0;
        }
        .cc-titles { flex: 1; min-width: 0; }
        .cc-title {
          font-size: 16px;
          font-weight: 700;
          color: var(--ec-text);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .cc-sub {
          font-size: 12px;
          color: var(--ec-text-3);
          margin-top: 1px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .cc-icon {
          width: 40px;
          height: 40px;
          border-radius: 12px;
          border: none;
          background: transparent;
          color: var(--ec-text-2);
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          touch-action: manipulation;
          -webkit-tap-highlight-color: transparent;
        }
        .cc-icon:active { background: var(--ec-surface-3); }
        .cc-icon:disabled { opacity: 0.6; cursor: default; }
        .cc-back { margin-left: -8px; margin-right: -4px; color: var(--ec-text); }
        .cc-close { border-radius: var(--ec-r-full); color: var(--ec-text-2); }
        .cc-close:hover, .cc-icon:hover:not(:disabled) { background: var(--ec-surface-2); color: var(--ec-text); }
        @media (pointer: coarse) { .cc-close { background: var(--ec-surface-2); color: var(--ec-text); } }

        .cc-body { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
        .cc-scroller {
          flex: 1;
          min-height: 0;
          overflow-y: auto;
          overscroll-behavior: contain;
          -webkit-overflow-scrolling: touch;
          padding: 18px 18px 12px;
          background: var(--ec-surface);
          display: flex;
          flex-direction: column;
          gap: 16px;
        }
        .cc-jump {
          position: absolute;
          left: 50%;
          bottom: 12px;
          transform: translateX(-50%);
          display: inline-flex;
          align-items: center;
          gap: 6px;
          min-height: 36px;
          padding: 0 14px;
          border-radius: 999px;
          border: 1px solid var(--ec-border);
          background: var(--ec-surface);
          color: var(--ec-accent-text);
          font: inherit;
          font-size: 12px;
          font-weight: 700;
          box-shadow: var(--ec-shadow-2);
          cursor: pointer;
          touch-action: manipulation;
        }

        .cc-footer {
          border-top: 1px solid var(--ec-border);
          background: var(--ec-surface);
          flex-shrink: 0;
        }
        .cc-prompts { padding: 10px 14px 2px; }
        .cc-prompts:empty { display: none; }
        .cc-composer { padding: 8px 12px 12px; }
        .cc-field {
          display: flex;
          align-items: flex-end;
          gap: 6px;
          border: 1px solid var(--ec-border);
          border-radius: 24px;
          background: var(--ec-surface-2);
          padding: 4px 4px 4px 16px;
          transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }
        .cc-field:focus-within {
          border-color: var(--ec-accent);
          box-shadow: 0 0 0 3px var(--ec-accent-soft);
        }
        .cc-input {
          flex: 1;
          min-width: 0;
          resize: none;
          border: none;
          outline: none;
          background: transparent;
          color: var(--ec-text);
          font-family: inherit;
          /* 16px: anything smaller makes iOS zoom the page on focus. */
          font-size: 16px;
          line-height: 1.45;
          padding: 8px 0;
          min-height: 40px;
          max-height: 132px;
          overflow-y: auto;
        }
        .cc-input:focus-visible { outline: none !important; }
        .cc-input::placeholder { color: var(--ec-text-3); }
        .cc-send {
          width: 40px;
          height: 40px;
          border-radius: 50%;
          border: none;
          background: var(--ec-accent);
          color: var(--ec-on-accent);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          cursor: pointer;
          touch-action: manipulation;
          transition: background 0.15s ease, transform 0.1s ease;
        }
        .cc-send:active:not(:disabled) { transform: scale(0.94); }
        .cc-send:disabled { background: var(--ec-surface-3); color: var(--ec-text-3); cursor: default; }
        .cc-send:focus-visible { outline: 2px solid var(--ec-accent); outline-offset: 2px; }
        .cc-stop { background: var(--ec-text); color: var(--ec-surface); }

        @media (pointer: coarse) {
          .cc-icon { width: 44px; height: 44px; }
          .cc-send { width: 44px; height: 44px; }
        }

        .cc-quota-pill { display: inline-flex; flex-shrink: 0; }
        .cc-lockwrap { margin: 0 14px 10px; }
        .cc-sub-quota { display: none; }

        @media (max-width: 600px) {
          .cc-quota-pill { display: none; }
          .cc-sub-quota { display: inline; }
          .has-quota .cc-sub-default { display: none; }
          .cc-scroller { padding: 16px 16px 12px; gap: 24px; }
          .cc-header { gap: 8px; padding: 8px 8px 8px 16px; min-height: 56px; }
          .cc-badge { width: 28px; height: 28px; border-radius: 8px; }
          .cc-title { font-weight: 600; }
          /* A hairline reads lighter than a hard rule above the keyboard. */
          .cc-footer { border-top-color: transparent; box-shadow: 0 -1px 0 var(--ec-border); }
          .cc-composer { padding: 8px 12px 12px; }
          /* Suggestions start a conversation; once the thread has messages
             they only push the composer up. */
          .cc-prompts-used { display: none; }
        }
      `}</style>
      <style jsx global>{`
        .coach-inline-shell {
          height: 100%;
          display: flex;
          flex-direction: column;
          min-width: 0;
          width: 100%;
          background: var(--ec-surface);
          border: 1px solid var(--ec-border);
          border-radius: 14px;
          overflow: hidden;
          box-shadow: var(--ec-shadow-1);
        }
      `}</style>
    </Container>
  );
}

function ModalShell({ children, onClose, open }) {
  // Laptop: a right-hand panel; phone: a dark bottom sheet (see SidePanel).
  return (
    <SidePanel open={open} onClose={onClose} label="Coach">
      {children}
    </SidePanel>
  );
}

// `coach-inline-shell` is a stable global class: the /coach page restyles it
// edge-to-edge when the chat goes full screen on a phone.
function InlineShell({ children }) {
  return <div className="coach-inline-shell">{children}</div>;
}

function EmptyState({ anchor, prompts, onSelect, disabled }) {
  const kindLine =
    anchor?.kind === "insight"      ? "Ask why this insight matters, or what to do about it."
    : anchor?.kind === "trade"      ? "Ask why this trade went the way it did, or what to repeat."
    : anchor?.kind === "reflection" ? "Ask about today's reflection."
    : anchor?.kind === "weekly-report" ? "Ask anything about this week's report."
    : "I've read your trades, reflections and weekly report.";
  return (
    <div className="cc-empty">
      <span className="cc-empty-badge" aria-hidden="true"><Sparkles size={20} /></span>
      <h2 className="cc-empty-title">What do you want to work on?</h2>
      <p className="cc-empty-sub">{kindLine}</p>
      <CoachQuickPrompts layout="grid" prompts={prompts} onSelect={onSelect} disabled={disabled} />
    </div>
  );
}

// Paid tiers hitting the daily / monthly AI Coach limit (Strategy PDF
// Section 6: "upgrade prompts: AI limit hit").
function CoachLimitBanner({ copy }) {
  return (
    <div className="cc-lockwrap">
      <LockedFeature compact tierLabel={copy.tierLabel} from="coach-limit" title={copy.title} text={copy.text} />
    </div>
  );
}

function QuotaExhaustedBanner({ quota }) {
  const limit = Number(quota?.limit) > 0 ? `${quota.limit} ` : "";
  const resets = quota?.resetsAt ? new Date(quota.resetsAt).toLocaleDateString() : "soon";
  return (
    <div className="cc-lockwrap">
      <LockedFeature
        compact
        tierLabel="Pro"
        from="coach-limit"
        title={`You've used your ${limit}free questions this week`}
        text={`They come back ${resets}. Pro gives you more every day.`}
      />
    </div>
  );
}
