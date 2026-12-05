"use client";

import { memo } from "react";
import { Sparkles, User, CloudOff, RotateCw } from "lucide-react";
import { Button, Spinner } from "@/features/shared/components/ui";
import { plainWords } from "@/features/coach-chat/lib/plainWords.mjs";

// Lightweight bubble. We treat double-newlines as paragraph breaks and single
// newlines as soft line breaks — enough structure for streaming Markdown-ish
// output without pulling in a Markdown parser.
// The model sometimes answers in light markdown. Show **bold** as bold and
// "- " / "* " list lines as bullets instead of raw asterisks. Built from
// React nodes only — never injected as HTML.
function renderInline(line, key) {
  const parts = String(line).split(/\*\*([^*\n]+)\*\*/g);
  return parts.map((part, i) => (i % 2 === 1 ? <strong key={`${key}-${i}`}>{part}</strong> : part));
}

function renderContent(text) {
  if (!text) return null;
  return String(text)
    .split(/\n{2,}/)
    .map((paragraph, pi) => {
      const lines = paragraph.split("\n").map((line) => line.replace(/^\s*[-*]\s+(?=\S)/, "• "));
      return (
        <p key={pi} className="cm-p">
          {lines.map((line, li) => (
            <span key={li}>
              {li > 0 && "\n"}
              {renderInline(line, `${pi}-${li}`)}
            </span>
          ))}
        </p>
      );
    });
}

// Layout lives in classes, not inline styles, so phones can restyle it: on a
// 360px screen two 30px avatars and an 82% bubble left ~240px for text. Below
// 600px the coach reply runs full width without a bubble (the ChatGPT/Claude
// pattern) and the user's own message stays a right-aligned bubble.
//
// A failure is shown calmly — muted text, normal border, no red. Red is for
// losses only, and a network blip is not the trader's fault.
function CoachMessage({ message, streaming, onRetry }) {
  const isAssistant = message.role === "assistant";
  const isError = message.status === "error";
  const isReconnecting = message.status === "reconnecting";
  const isStreaming = streaming && (message.status === "streaming" || isReconnecting);
  // `retryable` is set by the server. Retrying is pointless for a blocked
  // question or an exhausted quota, so those get no button.
  const canRetry =
    isError &&
    message.retryable &&
    Boolean(message.retryPrompt) &&
    Boolean(onRetry) &&
    !["COACH_QUOTA_EXHAUSTED", "COACH_BLOCKED"].includes(message.errorCode);

  const variant = isError ? "error" : isAssistant ? "assistant" : "user";

  let body;
  if (isError) {
    body = (
      <div className="cm-error">
        <CloudOff size={16} className="cm-error-icon" aria-hidden />
        <div role="alert">{message.content || "Coach couldn't reply. Your question wasn't counted."}</div>
      </div>
    );
  } else if (isReconnecting && !message.content) {
    body = (
      <div className="cm-status" role="status">
        <Spinner size="16px" />
        <span>Reconnecting to the coach… this can take up to a minute. You can leave and come back.</span>
      </div>
    );
  } else {
    // Coach answers never show internal field names; the trader's own text is left as typed.
    body = renderContent(isAssistant ? plainWords(message.content) : message.content)
      || <span className="cm-typing" aria-label="Coach is typing"><i /><i /><i /></span>;
  }

  return (
    <article className={`cm cm-${isAssistant ? "assistant" : "user"}`}>
      <div aria-hidden className="cm-avatar">
        {isAssistant ? <Sparkles size={16} /> : <User size={16} />}
      </div>

      <div className={`cm-bubble cm-bubble-${variant}`}>
        {isAssistant && (
          <div className="cm-label" aria-hidden>
            <Sparkles size={12} /> Coach
          </div>
        )}
        {body}

        {/* Only our own failures are worth re-asking. A blocked question or an
            exhausted quota will fail again the same way, so no button. */}
        {canRetry && (
          <Button
            variant="secondary"
            block
            className="cm-retry"
            icon={<RotateCw size={16} aria-hidden />}
            onClick={() => onRetry?.(message)}
          >
            Try again
          </Button>
        )}
        {isStreaming && message.content && <span aria-hidden className="cm-caret" />}
      </div>

      <style jsx>{`
        .cm {
          display: flex;
          gap: var(--ec-s-3);
          align-items: flex-start;
        }
        .cm-user { flex-direction: row-reverse; }

        .cm-avatar {
          width: 32px;
          height: 32px;
          border-radius: var(--ec-r-md);
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          background: var(--ec-accent-soft);
          color: var(--ec-accent-text);
        }
        .cm-user .cm-avatar { background: var(--ec-surface-2); color: var(--ec-text-2); }

        .cm-bubble {
          max-width: 82%;
          min-width: 60px;
          padding: var(--ec-s-3) var(--ec-s-4);
          border-radius: var(--ec-r-lg);
          color: var(--ec-text);
          font-size: 14px;
          overflow-wrap: anywhere;
        }
        .cm-bubble-assistant,
        .cm-bubble-error {
          background: var(--ec-surface);
          border: 1px solid var(--ec-border);
          border-top-left-radius: var(--ec-r-sm);
          box-shadow: var(--ec-shadow-1);
        }
        .cm-bubble-user {
          background: var(--ec-accent-soft);
          border: 1px solid var(--ec-border);
          border-top-right-radius: var(--ec-r-sm);
        }

        .cm-label { display: none; }

        .cm-bubble :global(.cm-p) {
          margin: 0;
          line-height: 1.6;
          white-space: pre-wrap;
        }
        .cm-bubble :global(.cm-p + .cm-p) { margin-top: var(--ec-s-2); }

        .cm-error,
        .cm-status {
          display: flex;
          gap: var(--ec-s-2);
          align-items: flex-start;
          color: var(--ec-text-2);
          line-height: 1.5;
        }
        .cm-error :global(.cm-error-icon) {
          flex-shrink: 0;
          margin-top: 2px;
          color: var(--ec-text-3);
        }
        .cm-status :global(.spinner-container) { flex-shrink: 0; margin-top: 2px; color: var(--ec-accent); }

        .cm-bubble :global(.cm-retry) { margin-top: var(--ec-s-3); }

        .cm-caret {
          display: inline-block;
          width: 6px;
          height: 13px;
          margin-left: var(--ec-s-1);
          background: var(--ec-accent);
          vertical-align: -2px;
          animation: coachblink 0.9s infinite;
        }
        .cm-typing { display: inline-flex; gap: var(--ec-s-1); padding: var(--ec-s-2) 0; }
        .cm-typing i {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: var(--ec-accent);
          animation: coachdot 1.2s infinite ease-in-out;
        }
        .cm-typing i:nth-child(2) { animation-delay: 0.15s; }
        .cm-typing i:nth-child(3) { animation-delay: 0.3s; }

        @keyframes coachblink {
          0%, 60% { opacity: 1; }
          61%, 100% { opacity: 0.15; }
        }
        @keyframes coachdot {
          0%, 80%, 100% { opacity: 0.3; transform: translateY(0); }
          40% { opacity: 1; transform: translateY(-3px); }
        }
        @media (prefers-reduced-motion: reduce) {
          .cm-caret, .cm-typing i { animation: none; }
        }

        @media (max-width: 600px) {
          .cm-avatar { display: none; }
          .cm-bubble { font-size: 16px; }

          .cm-bubble-assistant {
            max-width: 100%;
            width: 100%;
            padding: 0 2px;
            background: none;
            border: none;
            box-shadow: none;
          }
          .cm-label {
            display: flex;
            align-items: center;
            gap: var(--ec-s-1);
            margin-bottom: var(--ec-s-1);
            font-size: var(--ec-fs-1);
            font-weight: 700;
            color: var(--ec-accent-text);
          }
          .cm-bubble-user {
            max-width: 85%;
            border-radius: var(--ec-r-lg);
            border-bottom-right-radius: var(--ec-r-sm);
          }
          .cm-bubble-error { max-width: 100%; width: 100%; }
        }
      `}</style>
    </article>
  );
}

export default memo(CoachMessage);
