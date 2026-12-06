#!/usr/bin/env node
"use strict";

/**
 * Coach prompt size, old vs new, on REAL data. Read-only: it only reads
 * Mongo (Redis is never connected, so nothing is cached either) and calls
 * Gemini's free countTokens. No answer is generated, nothing is billed.
 *
 * For every question in one coach conversation it rebuilds the prompt the
 * way it was sent before (full 20-trade snapshot, 10 turns, timestamp) and
 * the way it is sent now (compact snapshot, 4 turns, trimmed answers), and
 * counts both.
 *
 *   cd backend
 *   REPORT_MONGO_URI="<uri>" REPORT_DNS_SERVERS=8.8.8.8 \
 *     node scripts/bench/coachPromptSize.js [--conversation <id>] [--in 1.5] [--out 9] [--fx 90]
 *
 * Default conversation: the one behind the latest metered coach call.
 */

const mongoose = require("mongoose");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const { appConfig } = require("../../config");
const coachContextService = require("../../services/coachContextService");
const { buildModelInput } = require("../../services/coachPromptService");
const { trimHistoryForModel } = require("../../services/coachChatService");
const { modelFor } = require("../../utils/geminiConfig");

function parseArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/, "");
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) { out[key] = next; i += 1; } else out[key] = true;
  }
  return out;
}

const args = parseArgs();
const RATE_IN = Number(args.in) || 1.5;
const RATE_OUT = Number(args.out) || 9;
const FX = Number(args.fx) || 90;
const OLD_TURNS = 10;

async function findConversation(db) {
  if (args.conversation) return new mongoose.Types.ObjectId(String(args.conversation));
  const last = await db.collection("aiusages").findOne(
    { feature: "coach", costSource: "metered", operationId: { $gt: "" } },
    { sort: { createdAt: -1 } }
  );
  if (!last) throw new Error("No metered coach call found");
  const msg = await db.collection("coachmessages").findOne({ _id: new mongoose.Types.ObjectId(last.operationId) });
  if (!msg) throw new Error("Coach message for the latest call not found");
  return msg.conversation;
}

async function main() {
  const dns = String(process.env.REPORT_DNS_SERVERS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (dns.length) require("dns").setServers(dns);
  await mongoose.connect(process.env.REPORT_MONGO_URI || appConfig.mongoUri, { readPreference: "secondaryPreferred" });
  const db = mongoose.connection.db;

  const conversationId = await findConversation(db);
  const conversation = await db.collection("coachconversations").findOne({ _id: conversationId });
  const messages = await db.collection("coachmessages")
    .find({ conversation: conversationId, superseded: { $ne: true } })
    .sort({ createdAt: 1, _id: 1 })
    .toArray();
  const market = await coachContextService.resolveMarket({ market: conversation.market, userId: conversation.user });
  const full = await coachContextService.buildContext({ userId: conversation.user, market });
  const oldContext = coachContextService.fullView(full);
  const compactFor = (question) => {
    const { contextText, tradesText } = coachContextService.compactPromptParts(full, question);
    return { contextText, tradesText };
  };

  // Real usage rows for these questions, for "billed then" input tokens.
  const usage = await db.collection("aiusages")
    .find({ feature: "coach", costSource: "metered", operationId: { $in: messages.map((m) => String(m._id)) } })
    .toArray();
  const billedInput = new Map(usage.map((u) => [u.operationId, u]));

  const model = new GoogleGenerativeAI(appConfig.ai.geminiApiKey).getGenerativeModel({ model: modelFor("coach") });
  const count = async (input) => (await model.countTokens({ generateContentRequest: input })).totalTokens;

  const rows = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const before = messages.slice(0, i);
    const oldInput = buildModelInput({
      context: oldContext,
      anchor: conversation.anchor,
      history: before.slice(-OLD_TURNS * 2),
      nextUserMessage: m.content,
    });
    // The old build sent the timestamp too.
    oldInput.contents[0].parts[0].text = oldInput.contents[0].parts[0].text.replace(
      "Trader Context (JSON):\n{",
      `Trader Context (JSON):\n{"version":"v2","generatedAt":"${new Date().toISOString()}",`
    );
    const newInput = buildModelInput({
      ...compactFor(m.content),
      anchor: conversation.anchor,
      history: trimHistoryForModel(before.slice(-24)),
      nextUserMessage: m.content,
    });
    const [oldTokens, newTokens] = [await count(oldInput), await count(newInput)];
    rows.push({ question: rows.length + 1, billed: billedInput.get(String(m._id)), oldTokens, newTokens });
  }

  console.log(`Conversation ${String(conversationId).slice(-6)} · market ${market} · ${full.tradePool.length} trades in the pool\n`);
  console.log("| Q | Billed input then | Old prompt now | New prompt | Saved |");
  console.log("|---:|---:|---:|---:|---:|");
  for (const r of rows) {
    const billed = r.billed ? r.billed.inputTokens : "-";
    console.log(`| ${r.question} | ${billed} | ${r.oldTokens} | ${r.newTokens} | ${Math.round((1 - r.newTokens / r.oldTokens) * 100)}% |`);
  }
  const avg = (k) => rows.reduce((s, r) => s + r[k], 0) / (rows.length || 1);
  const billedRows = rows.filter((r) => r.billed);
  const avgOut = billedRows.length ? billedRows.reduce((s, r) => s + r.billed.outputTokens, 0) / billedRows.length : 0;
  const avgThink = billedRows.length ? billedRows.reduce((s, r) => s + r.billed.thinkingTokens, 0) / billedRows.length : 0;
  const inr = (input, out, think) => ((input * RATE_IN + (out + think) * RATE_OUT) / 1e6) * FX;
  console.log(`\nAverage input: old ${Math.round(avg("oldTokens"))} → new ${Math.round(avg("newTokens"))} tokens`);
  console.log(`Answer ${Math.round(avgOut)} + thinking ${Math.round(avgThink)} tokens (from the real replies)`);
  console.log(`Cost per question at $${RATE_IN}/$${RATE_OUT}: old ₹${inr(avg("oldTokens"), avgOut, avgThink).toFixed(3)} → new ₹${inr(avg("newTokens"), avgOut, avgThink).toFixed(3)}`);
  console.log("\nNEW PROMPT (last question), for a read-through:\n");
  const lastQuestion = [...messages].reverse().find((x) => x.role === "user")?.content || "";
  const lastNew = buildModelInput({ ...compactFor(lastQuestion), anchor: conversation.anchor, history: [], nextUserMessage: lastQuestion });
  console.log(lastNew.contents[0].parts[0].text);
  console.log(`\n--- sent with the question ---\n${lastNew.contents.at(-1).parts[0].text}`);
  // How trade picking behaves on typical questions (no tokens counted).
  for (const q of String(args.probe || "").split("|").filter(Boolean)) {
    console.log(`\n--- probe: ${q} ---\n${compactFor(q).tradesText}`);
  }
}

main()
  .catch((error) => {
    console.error("coachPromptSize failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
