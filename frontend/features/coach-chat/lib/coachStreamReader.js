// Reads the coach SSE stream. Kept free of app imports so it can be unit
// tested with `node --test`.
//
// Wire format negotiated with the backend:
//   event: meta     -> { conversationId, userMessageId, quota }
//   event: context  -> { cached, sourceHash, tradeCount, ... }
//   event: delta    -> { text }
//   event: status   -> { state: "reconnecting", attempt }
//   event: done     -> { ok: true }
//   event: error    -> { code, message, retryable, userMessageId, quota }

export function parseSseChunk(buffer, onEvent) {
  // SSE splits messages on a blank line. Anything before the first blank line
  // belongs to the next event; we keep the trailing partial in the buffer.
  let idx;
  while ((idx = buffer.indexOf("\n\n")) >= 0) {
    const rawEvent = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 2);
    const lines = rawEvent.split("\n");
    let eventName = "message";
    const dataLines = [];
    for (const line of lines) {
      if (!line || line.startsWith(":")) continue; // heartbeat or comment
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    const data = dataLines.join("\n");
    if (data) {
      let parsed = null;
      try { parsed = JSON.parse(data); } catch { parsed = { raw: data }; }
      onEvent(eventName, parsed);
    } else {
      onEvent(eventName, null);
    }
  }
  return buffer;
}

export async function readCoachEventStream({
  reader,
  signal,
  onMeta,
  onContext,
  onDelta,
  onStatus,
  onDone,
  onError,
}) {
  const decoder = new TextDecoder();
  let buffer = "";
  // A stream must end with `done` or `error`. One that just stops (dropped
  // connection, proxy cut, server timeout) used to leave the bubble half
  // filled with no Retry button; report it as a retryable failure instead.
  let sawTerminalEvent = false;
  let userMessageId = null;
  const reportInterrupted = () => {
    if (sawTerminalEvent || signal?.aborted) return;
    sawTerminalEvent = true;
    const err = new Error("The connection dropped before the coach finished. Tap retry.");
    err.code = "COACH_STREAM_ERROR";
    err.retryable = true;
    err.userMessageId = userMessageId;
    onError?.(err);
  };

  try {
    while (true) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (readError) {
        if (signal?.aborted) throw readError;
        reportInterrupted();
        return;
      }
      const { done, value } = chunk;
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      buffer = parseSseChunk(buffer, (eventName, data) => {
        if (eventName === "meta") {
          userMessageId = data?.userMessageId || userMessageId;
          onMeta?.(data);
        }
        else if (eventName === "context") onContext?.(data);
        else if (eventName === "delta")   onDelta?.(data?.text || "");
        else if (eventName === "status")  onStatus?.(data || {});
        else if (eventName === "done") {
          sawTerminalEvent = true;
          onDone?.(data);
        }
        else if (eventName === "error") {
          sawTerminalEvent = true;
          const err = new Error(data?.message || "Coach error");
          err.code = data?.code || "COACH_STREAM_ERROR";
          // The server decides what's worth retrying — a blocked question or
          // an exhausted quota isn't, however the stream ended.
          err.retryable = Boolean(data?.retryable);
          err.userMessageId = data?.userMessageId || null;
          err.quota = data?.quota || null;
          onError?.(err);
        }
      });
    }
    reportInterrupted();
  } finally {
    try { reader.releaseLock(); } catch { /* noop */ }
  }
}
