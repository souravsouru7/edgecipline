import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSseChunk, readCoachEventStream } from "./coachStreamReader.js";

const encoder = new TextEncoder();

function readerFrom(chunks, { failAfter = null } = {}) {
  let i = 0;
  return {
    async read() {
      if (failAfter !== null && i === failAfter) throw new TypeError("network error");
      if (i >= chunks.length) return { done: true, value: undefined };
      return { done: false, value: encoder.encode(chunks[i++]) };
    },
    releaseLock() {},
  };
}

function collect() {
  const seen = { meta: [], deltas: [], done: 0, errors: [] };
  return {
    seen,
    handlers: {
      onMeta: (d) => seen.meta.push(d),
      onDelta: (t) => seen.deltas.push(t),
      onDone: () => { seen.done += 1; },
      onError: (e) => seen.errors.push(e),
    },
  };
}

const meta = 'event: meta\ndata: {"userMessageId":"um-1"}\n\n';

test("a complete stream delivers deltas and done, no error", async () => {
  const { seen, handlers } = collect();
  await readCoachEventStream({
    reader: readerFrom([meta, 'event: delta\ndata: {"text":"Hi "}\n\n', 'event: delta\ndata: {"text":"there"}\n\nevent: done\ndata: {"ok":true}\n\n']),
    ...handlers,
  });
  assert.deepEqual(seen.deltas, ["Hi ", "there"]);
  assert.equal(seen.done, 1);
  assert.equal(seen.errors.length, 0);
});

test("a stream that ends without done/error is reported as a retryable failure", async () => {
  const { seen, handlers } = collect();
  await readCoachEventStream({ reader: readerFrom([meta, 'event: delta\ndata: {"text":"partial"}\n\n']), ...handlers });
  assert.equal(seen.errors.length, 1);
  assert.equal(seen.errors[0].code, "COACH_STREAM_ERROR");
  assert.equal(seen.errors[0].retryable, true);
  assert.equal(seen.errors[0].userMessageId, "um-1");
});

test("a dropped connection mid-read is reported once, as retryable, without throwing", async () => {
  const { seen, handlers } = collect();
  await readCoachEventStream({ reader: readerFrom([meta, 'event: delta\ndata: {"text":"par"}\n\n'], { failAfter: 2 }), ...handlers });
  assert.equal(seen.errors.length, 1);
  assert.equal(seen.errors[0].retryable, true);
});

test("a server error event is passed through unchanged and not doubled", async () => {
  const { seen, handlers } = collect();
  await readCoachEventStream({
    reader: readerFrom([meta, 'event: error\ndata: {"code":"COACH_BLOCKED","message":"no","retryable":false}\n\n']),
    ...handlers,
  });
  assert.equal(seen.errors.length, 1);
  assert.equal(seen.errors[0].code, "COACH_BLOCKED");
  assert.equal(seen.errors[0].retryable, false);
});

test("a user-initiated abort is not reported as a failure", async () => {
  const { seen, handlers } = collect();
  const controller = new AbortController();
  controller.abort();
  await readCoachEventStream({ reader: readerFrom([meta]), signal: controller.signal, ...handlers });
  assert.equal(seen.errors.length, 0);
});

test("parseSseChunk keeps a trailing partial event; a heartbeat carries no data", () => {
  const events = [];
  const rest = parseSseChunk(':\n\nevent: delta\ndata: {"text":"a"}\n\nevent: delta\ndata: {"te', (n, d) => events.push([n, d]));
  // A heartbeat surfaces as an empty "message" event, which the reader ignores.
  assert.deepEqual(events, [["message", null], ["delta", { text: "a" }]]);
  assert.equal(rest, 'event: delta\ndata: {"te');
});

test("a reconnecting status reaches onStatus before the answer", async () => {
  const { seen, handlers } = collect();
  const statuses = [];
  await readCoachEventStream({
    reader: readerFrom([meta, 'event: status\ndata: {"state":"reconnecting","attempt":2}\n\n', 'event: delta\ndata: {"text":"Hi"}\n\nevent: done\ndata: {"ok":true}\n\n']),
    ...handlers,
    onStatus: (s) => statuses.push(s),
  });
  assert.deepEqual(statuses, [{ state: "reconnecting", attempt: 2 }]);
  assert.deepEqual(seen.deltas, ["Hi"]);
  assert.equal(seen.errors.length, 0);
});
