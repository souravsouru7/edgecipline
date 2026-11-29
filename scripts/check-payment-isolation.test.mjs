// Self-test for scripts/check-payment-isolation.js: the check must pass on the
// real tree and FAIL on each deliberately broken copy. A guard that cannot be
// shown to fail is not a guard.
//
//   node --test scripts/check-payment-isolation.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repoRoot, "scripts", "check-payment-isolation.js");

// Exactly the files the check reads (plus the stubs it requires to exist).
const FILES = [
  "frontend/features/premium/utils/paywallRouting.mjs",
  "frontend/features/premium/utils/subscriptionCard.mjs",
  "frontend/components/PaywallGate.js",
  "frontend/components/AppStorePaywall.js",
  "frontend/components/SmartPaywall.disabled.js",
  "frontend/components/PlayBillingPaywall.disabled.js",
  "frontend/components/AppStorePaywall.disabled.js",
  "frontend/app/settings/page.js",
  "frontend/next.config.ts",
  "frontend/package.json",
  "frontend/scripts/build-mobile.mjs",
  "frontend/config/payments.js",
];

function makeTree() {
  const dir = mkdtempSync(path.join(tmpdir(), "payiso-"));
  for (const file of FILES) {
    const target = path.join(dir, file);
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(path.join(repoRoot, file), target);
  }
  return dir;
}

function edit(dir, file, from, to) {
  const target = path.join(dir, file);
  const source = readFileSync(target, "utf8");
  assert.ok(source.includes(from), `fixture setup: "${from}" not found in ${file}`);
  writeFileSync(target, source.replace(from, to));
}

function run(dir) {
  const result = spawnSync(process.execPath, [script], {
    env: { ...process.env, PAYMENT_ISOLATION_ROOT: dir },
    encoding: "utf8",
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

function expectFailure(mutate, expected) {
  const dir = makeTree();
  try {
    mutate(dir);
    const { status, output } = run(dir);
    assert.equal(status, 1, `expected the check to fail, got:\n${output}`);
    assert.match(output, expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("passes on the real repository", () => {
  const result = spawnSync(process.execPath, [script], { cwd: repoRoot, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /iOS -> Apple In-App Purchase/);
});

test("passes on an unmodified copy (the fixture itself is sound)", () => {
  const dir = makeTree();
  try {
    assert.equal(run(dir).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fails when iOS is routed to Razorpay", () => {
  expectFailure(
    (dir) => edit(dir, "frontend/features/premium/utils/paywallRouting.mjs",
      'if (platform === "ios") return PROVIDER_APP_STORE;', 'if (platform === "ios") return PROVIDER_RAZORPAY;'),
    /platform === "ios"\) return PROVIDER_APP_STORE/
  );
});

test("fails when the AppStorePaywall alias is removed", () => {
  expectFailure(
    (dir) => edit(dir, "frontend/next.config.ts",
      '"@/components/AppStorePaywall": "./components/AppStorePaywall.disabled.js"', ""),
    /resolveAlias "@\/components\/AppStorePaywall"/
  );
});

test("fails when the AppStorePaywall stub is missing", () => {
  expectFailure(
    (dir) => unlinkSync(path.join(dir, "frontend/components/AppStorePaywall.disabled.js")),
    /AppStorePaywall\.disabled\.js: the inert stub/
  );
});

test("fails when a feature imports a paywall directly", () => {
  expectFailure(
    (dir) => {
      mkdirSync(path.join(dir, "frontend/features/x"), { recursive: true });
      writeFileSync(path.join(dir, "frontend/features/x/Upsell.js"), 'import AppStorePaywall from "@/components/AppStorePaywall";\n');
    },
    /features\/x\/Upsell\.js: imports @\/components\/AppStorePaywall directly/
  );
});

test("fails when a new file reaches the StoreKit bridge", () => {
  expectFailure(
    (dir) => {
      mkdirSync(path.join(dir, "frontend/features/x"), { recursive: true });
      writeFileSync(path.join(dir, "frontend/features/x/Buy.js"), 'import { purchase } from "@/plugins/EdgeStoreKitPlugin";\n');
    },
    /Buy\.js: imports @\/plugins\/EdgeStoreKitPlugin/
  );
});

test("fails when the iOS build pins Razorpay on", () => {
  expectFailure(
    (dir) => {
      const file = "frontend/scripts/build-mobile.mjs";
      const target = path.join(dir, file);
      const source = readFileSync(target, "utf8");
      const iosStart = source.indexOf("ios: {");
      const fixed = source.slice(0, iosStart)
        + source.slice(iosStart).replace('NEXT_PUBLIC_PAYMENTS_ENABLED: "false"', 'NEXT_PUBLIC_PAYMENTS_ENABLED: "true"');
      writeFileSync(target, fixed);
    },
    /TARGETS\.ios must pin NEXT_PUBLIC_PAYMENTS_ENABLED: "false"/
  );
});

test("fails when App Store billing is not gated to native iOS", () => {
  expectFailure(
    (dir) => edit(dir, "frontend/config/payments.js", "APP_STORE_BILLING_ENABLED && isNativeIOS()", "APP_STORE_BILLING_ENABLED"),
    /canShowAppStoreBilling\(\) must require BOTH/
  );
});

test("fails when Settings offers Apple's manage sheet without the iOS check", () => {
  expectFailure(
    (dir) => edit(dir, "frontend/app/settings/page.js",
      "showsAppStoreActions(subscription, profile?.isPremium, isIOSNative())",
      "showsAppStoreActions(subscription, profile?.isPremium, true)"),
    /showsAppStoreActions must be passed isIOSNative\(\)/
  );
});
