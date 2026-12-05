"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createConversation,
  deleteConversation,
  getConversation,
  getCoachQuota,
  getQuickPrompts,
  listConversations,
  refreshCoachContext,
} from "@/features/coach-chat/api/coachApi";
import { streamCoachMessage } from "@/features/coach-chat/lib/streamCoach";
import {
  AUTO_RETRY_DELAY_MS,
  OFFLINE_MESSAGE,
  isAbort,
  isOffline,
  normaliseClientError,
  shouldAutoRetry,
} from "@/features/coach-chat/lib/coachRetry.mjs";

const KEYS = {
  quota: ["coach", "quota"],
  quickPrompts: (a = "freeform") => ["coach", "quick-prompts", a],
  conversations: (anchorKind) => ["coach", "conversations", anchorKind || "all"],
  conversation: (id) => ["coach", "conversation", id],
};

function invalidateCoach(qc) {
  qc.invalidateQueries({ queryKey: ["coach"] });
}

export function useCoachQuota() {
  return useQuery({
    queryKey: KEYS.quota,
    queryFn: ({ signal }) => getCoachQuota(signal),
    staleTime: 30 * 1000,
  });
}

export function useQuickPrompts(anchorKind = "freeform") {
  return useQuery({
    queryKey: KEYS.quickPrompts(anchorKind),
    queryFn: ({ signal }) => getQuickPrompts(anchorKind, signal),
    staleTime: 5 * 60 * 1000,
  });
}

export function useCoachConversations(anchorKind) {
  return useQuery({
    queryKey: KEYS.conversations(anchorKind),
    queryFn: ({ signal }) => listConversations(20, anchorKind, signal),
    staleTime: 30 * 1000,
  });
}

export function useCoachConversation(id) {
  return useQuery({
    queryKey: KEYS.conversation(id),
    queryFn: ({ signal }) => getConversation(id, signal),
    enabled: Boolean(id),
    staleTime: 15 * 1000,
  });
}

export function useCreateConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createConversation,
    onSuccess: () => invalidateCoach(qc),
  });
}

export function useDeleteConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteConversation,
    onSuccess: () => invalidateCoach(qc),
  });
}

export function useRefreshCoachContext() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: refreshCoachContext,
    onSuccess: () => invalidateCoach(qc),
  });
}

// Streaming hook. Encapsulates the optimistic user bubble + the live assistant
// bubble so any consumer just calls `send("question")` and reads `messages`,
// `streaming`, `error`.
//
// Failures are handled so a short blip never needs the trader to act:
//   - the server retries dropped connections itself and sends `status:
//     reconnecting`, shown as "Reconnecting…" on the bubble;
//   - if it still fails with one of our own errors, we retry once more after
//     3s, quietly, before showing a calm error with "Try again";
//   - Stop, closing the chat, or being offline never trigger a retry.
export function useCoachStream(initialConversation) {
  const qc = useQueryClient();
  const [conversation, setConversation] = useState(initialConversation || null);
  const [messages, setMessages] = useState(initialConversation?.messages || []);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState(null);
  const [quota, setQuota] = useState(null);
  const abortRef = useRef(null);
  const retryTimerRef = useRef(null);
  const mountedRef = useRef(true);
  const sendRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      // Closing the chat: stop the answer and any retry still waiting.
      mountedRef.current = false;
      clearTimeout(retryTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  // A different thread was opened: show it. Done during render (React's
  // "adjust state when a prop changes" pattern) rather than in an effect.
  const initialId = initialConversation?.conversation?._id;
  const [shownId, setShownId] = useState(initialId);
  if (initialId !== shownId) {
    setShownId(initialId);
    setConversation(initialConversation || null);
    setMessages(initialConversation?.messages || []);
  }

  const stop = useCallback(() => {
    const waitingToRetry = Boolean(retryTimerRef.current);
    clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    abortRef.current?.abort();
    setStreaming(false);
    // Stopped between the failure and the automatic retry: nothing is running,
    // so turn the waiting bubble into a normal failed one the trader can retry.
    if (waitingToRetry) {
      setMessages((prev) => prev.map((m) => (
        m.status === "reconnecting" && !m.content
          ? { ...m, status: "error", content: "Stopped. Your question wasn't counted." }
          : m
      )));
    }
  }, []);

  const send = useCallback(async ({ conversationId, content, anchor, market, retryOfUserMessageId, replaceIds, isAutoRetry = false }) => {
    if (isOffline()) {
      const offline = new Error(OFFLINE_MESSAGE);
      offline.code = "COACH_OFFLINE";
      setError(offline);
      return false;
    }
    clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    setError(null);
    let id = conversationId || conversation?.conversation?._id;
    if (!id) {
      try {
        const created = await createConversation({ anchor, market });
        id = created.conversation._id;
        setConversation({ conversation: created.conversation, messages: [] });
      } catch (err) {
        setError(normaliseClientError(err));
        return false;
      }
    }

    // Optimistic user message + placeholder assistant message.
    const stamp = Date.now();
    const localUserId = `optimistic-user-${stamp}`;
    const localAssistantId = `optimistic-assistant-${stamp + 1}`;
    const drop = new Set(replaceIds || []);
    setMessages((prev) => ([
      // On a retry the server retires the failed pair, so drop it here too
      // instead of stacking a second copy of the same question.
      ...prev.filter((m) => {
        if (drop.has(m._id)) return false;
        if (!retryOfUserMessageId) return true;
        return m.serverUserMessageId !== retryOfUserMessageId && m.retryUserMessageId !== retryOfUserMessageId;
      }),
      { _id: localUserId, role: "user", content, status: "complete", createdAt: new Date().toISOString() },
      { _id: localAssistantId, role: "assistant", content: "", status: isAutoRetry ? "reconnecting" : "streaming", createdAt: new Date().toISOString() },
    ]));

    const patchAssistant = (patch) => {
      setMessages((prev) => prev.map((m) => (m._id === localAssistantId ? { ...m, ...(typeof patch === "function" ? patch(m) : patch) } : m)));
    };

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    let serverUserMessageId = null;
    let failure = null;
    let autoRetrying = false;

    try {
      await streamCoachMessage({
        conversationId: id,
        content,
        retryOfUserMessageId,
        signal: controller.signal,
        onMeta: (data) => {
          if (data?.quota) {
            setQuota(data.quota);
            qc.setQueryData(KEYS.quota, { quota: data.quota });
          }
          // Remember the server's id for this question: a later retry has to
          // name the turn it is replacing.
          if (data?.userMessageId) {
            serverUserMessageId = data.userMessageId;
            setMessages((prev) =>
              prev.map((m) =>
                m._id === localUserId ? { ...m, serverUserMessageId: data.userMessageId } : m
              )
            );
          }
        },
        onStatus: (data) => {
          if (data?.state === "reconnecting") {
            patchAssistant((m) => (m.content ? {} : { status: "reconnecting" }));
          }
        },
        onDelta: (chunk) => {
          patchAssistant((m) => ({ status: "streaming", content: (m.content || "") + chunk }));
        },
        onDone: () => {
          patchAssistant({ status: "complete" });
        },
        onError: (err) => {
          failure = err;
        },
      });
    } catch (err) {
      if (!failure) failure = err;
    }

    const aborted = isAbort(failure, controller.signal);
    if (aborted) {
      // Stop pressed or chat closed: keep what arrived, drop an empty bubble.
      // The server refunds an unfinished answer, so nothing is charged.
      setMessages((prev) => prev.flatMap((m) => {
        if (m._id !== localAssistantId) return [m];
        return m.content ? [{ ...m, status: "complete" }] : [];
      }));
    } else if (failure) {
      const err = normaliseClientError(failure);
      // A refunded failure hands back the slot, so trust the server's fresh
      // count over the optimistic one we showed on send.
      if (err?.quota) {
        setQuota(err.quota);
        qc.setQueryData(KEYS.quota, { quota: err.quota });
      }
      // A limit answer may come without a count: refetch so every counter
      // (chat header, /coach list) shows the same "0 left".
      if (["COACH_DAILY_LIMIT", "COACH_MONTHLY_LIMIT", "COACH_QUOTA_EXHAUSTED"].includes(err?.code)) {
        qc.invalidateQueries({ queryKey: KEYS.quota });
      }
      const retryUserMessageId = err.userMessageId || serverUserMessageId || null;
      autoRetrying = mountedRef.current && shouldAutoRetry(err, { isAutoRetry, offline: isOffline() });

      setMessages((prev) => prev.map((m) => {
        if (m._id !== localAssistantId) return m;
        // Everything a retry needs, carried on the failed bubble.
        const retryInfo = {
          errorCode: err.code || "COACH_STREAM_ERROR",
          retryable: Boolean(err.retryable),
          retryPrompt: content,
          retryUserMessageId,
          localPairIds: [localUserId, localAssistantId],
        };
        if (autoRetrying) return { ...m, ...retryInfo, status: "reconnecting" };
        return { ...m, ...retryInfo, status: "error", content: m.content || err.message };
      }));

      if (autoRetrying) {
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          if (!mountedRef.current) return;
          sendRef.current?.({
            conversationId: id,
            content,
            retryOfUserMessageId: retryUserMessageId || undefined,
            replaceIds: [localUserId, localAssistantId],
            isAutoRetry: true,
          });
        }, AUTO_RETRY_DELAY_MS);
      } else {
        setError(err);
      }
    }

    if (mountedRef.current && !autoRetrying) setStreaming(false);
    qc.invalidateQueries({ queryKey: KEYS.conversations() });
    qc.invalidateQueries({ queryKey: KEYS.conversation(id) });
    qc.invalidateQueries({ queryKey: KEYS.quota });
    // The question is in the thread now (answered, failed with "Try again",
    // or retrying). Only an offline send or a thread that couldn't be created
    // returns false, so the composer can put the text back.
    return true;
  }, [conversation?.conversation?._id, qc]);

  // The auto-retry timer calls the latest `send`, not the one it was set from.
  useEffect(() => { sendRef.current = send; }, [send]);

  const clearError = useCallback(() => setError(null), []);

  // Re-ask the question from a failed bubble. The server retires the old turn,
  // so this reads as the same question answering on the second go rather than
  // a new one appended underneath.
  const retry = useCallback((failedMessage) => {
    const prompt = failedMessage?.retryPrompt;
    if (!prompt) return;
    return send({
      content: prompt,
      retryOfUserMessageId: failedMessage.retryUserMessageId || undefined,
      replaceIds: failedMessage.localPairIds,
    });
  }, [send]);

  return useMemo(() => ({
    conversation,
    messages,
    streaming,
    error,
    quota,
    send,
    retry,
    stop,
    setConversation,
    setMessages,
    clearError,
  }), [conversation, messages, streaming, error, quota, send, retry, stop, clearError]);
}
