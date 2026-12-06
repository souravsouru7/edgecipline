import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONFIDENCE, EMOTIONS, ENTRY_BASIS, MISTAKE_TAGS, MOODS, mistakeLabel, mistakeOptions, moodLabel,
} from "./tradeTags.mjs";

const unique = (arr) => new Set(arr).size === arr.length;

test("lists have unique values", () => {
  assert.ok(unique(MOODS.map((m) => m.value)));
  assert.ok(unique(EMOTIONS.map((e) => e.tag)));
  assert.ok(unique(MISTAKE_TAGS.map((m) => m.value)));
  assert.ok(unique(CONFIDENCE.map((c) => c.value)));
  assert.ok(unique(ENTRY_BASIS.map((e) => e.value)));
});

test("moods are 1-5 and confidence matches the server enum", () => {
  assert.deepEqual(MOODS.map((m) => m.value), [1, 2, 3, 4, 5]);
  assert.deepEqual(CONFIDENCE.map((c) => c.value), ["Low", "Medium", "High", "Overconfident"]);
  assert.deepEqual(ENTRY_BASIS.map((e) => e.value).sort(), ["Custom", "Emotion", "Impulsive", "Plan"]);
});

test("emotion tags fit the server limit (50 chars)", () => {
  assert.ok(EMOTIONS.every((e) => e.tag.length <= 50));
});

test("mistake options follow market and instrument", () => {
  const forex = mistakeOptions({ market: "Forex" }).map((m) => m.value);
  assert.ok(!forex.includes("Wrong strike") && !forex.includes("Wrong stock"));
  const opt = mistakeOptions({ market: "Indian_Market", instrumentType: "OPTION" }).map((m) => m.value);
  assert.ok(opt.includes("Wrong strike") && !opt.includes("Wrong stock"));
  const eq = mistakeOptions({ market: "Indian_Market", instrumentType: "EQUITY" }).map((m) => m.value);
  assert.ok(eq.includes("Wrong stock") && !eq.includes("Wrong strike"));
});

test("labels for saved values, aliases and free text", () => {
  assert.equal(mistakeLabel("No SL"), "No stop loss");
  assert.equal(mistakeLabel("Early Entry"), "Early entry");
  assert.equal(mistakeLabel("my own words"), "my own words");
  assert.equal(mistakeLabel(""), "");
  assert.equal(moodLabel(4), "Good");
});
