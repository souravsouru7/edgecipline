// node --test services/checklistReminder.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildNotificationItems, planReminderSync, reminderProblem } from "./checklistReminder.mjs";

const market = "Forex";
const setup = {
  _id: "s1",
  name: "London sweep",
  rules: [{ _id: "r1", label: "Sweep of highs" }, { _id: "r2", label: "  " }, { _id: "r3", label: "Risk under 1%" }],
};
const settings = {
  enabled: true, strategyId: "s1", strategyName: "London sweep", notificationTime: "13:30",
  repeatMode: "weekdays", customDays: [1, 2, 3, 4, 5], persistent: true, resetEnabled: true, resetTime: "00:00",
};
const plan = (over = {}) => planReminderSync({ settings, strategies: [setup], market, native: { enabled: false, items: [] }, ...over });
// What the phone reports once the plan has been applied and a rule is ticked.
const applied = () => {
  const { config } = plan();
  return { ...config, items: config.items.map((item, i) => ({ ...item, checked: i === 0 })) };
};

test("a fresh install gets the account's reminder back", () => {
  const { type, config } = plan();
  assert.equal(type, "configure");
  assert.equal(config.notificationTime, "13:30");
  assert.deepEqual(config.items, [{ id: "r1", label: "Sweep of highs" }, { id: "r3", label: "Risk under 1%" }]);
});

test("a phone already in step is left alone, ticks included", () => {
  assert.equal(plan({ native: applied() }).type, "none");
});

test("a setup or time changed elsewhere is applied", () => {
  const edited = { ...setup, rules: [{ _id: "r1", label: "Sweep of lows" }] };
  assert.equal(plan({ native: applied(), strategies: [edited] }).type, "configure");
  assert.equal(plan({ native: applied(), strategies: [{ ...setup, name: "NY sweep" }] }).type, "configure");
  assert.equal(plan({ native: applied(), settings: { ...settings, notificationTime: "14:00" } }).type, "configure");
});

test("custom days are compared in any order, and only when they are used", () => {
  const custom = { ...settings, repeatMode: "custom", customDays: [2, 1] };
  const phone = { ...applied(), repeatMode: "custom" };
  assert.equal(plan({ settings: custom, native: { ...phone, customDays: [1, 2] } }).type, "none");
  assert.equal(plan({ settings: custom, native: { ...phone, customDays: [1] } }).type, "configure");
  assert.equal(plan({ settings: custom, native: { ...phone, customDays: undefined } }).type, "none", "iOS");
  assert.equal(plan({ native: { ...applied(), customDays: [7] } }).type, "none", "weekdays ignores them");
});

test("a reminder that is off, or whose setup is gone, is removed from the phone", () => {
  assert.equal(plan({ native: applied(), settings: { ...settings, enabled: false } }).type, "cancel");
  assert.equal(plan({ native: applied(), strategies: [] }).type, "cancel");
  assert.equal(plan({ native: applied(), settings: { ...settings, strategyId: null, strategyName: "" } }).type, "cancel");
  assert.equal(plan({ settings: { ...settings, enabled: false } }).type, "none");
});

test("older settings that saved only the setup's name still work", () => {
  assert.equal(plan({ settings: { ...settings, strategyId: null } }).type, "configure");
});

test("at most eight rules are sent", () => {
  const rules = Array.from({ length: 12 }, (_, i) => ({ _id: `r${i}`, label: `Rule ${i}` }));
  assert.equal(buildNotificationItems(rules).length, 8);
});

test("a reminder that could never show can't be switched on", () => {
  assert.equal(reminderProblem({ setup, repeatMode: "weekdays", customDays: [] }), "");
  assert.match(reminderProblem({ setup: null, repeatMode: "daily" }), /Create a setup/);
  assert.match(reminderProblem({ setup: { ...setup, rules: [{ label: " " }] }, repeatMode: "daily" }), /no rules/);
  assert.match(reminderProblem({ setup, repeatMode: "custom", customDays: [] }), /at least one day/);
});
