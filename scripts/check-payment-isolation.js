#!/usr/bin/env node

// Purchase surfaces must stay on their own platform.
//
//   web      Razorpay              (NEXT_PUBLIC_PAYMENTS_ENABLED)
//   Android  Google Play Billing   (NEXT_PUBLIC_PLAY_BILLING_ENABLED)
//   iOS      Apple In-App Purchase (NEXT_PUBLIC_APP_STORE_BILLING_ENABLED)
//
// Each build compiles in exactly one purchase mechanism. Getting this wrong is
// not a UI bug. A third-party checkout inside the iOS app is an automatic
// rejection under App Store Guideline 3.1.1, and a non-Play checkout for
// digital goods inside the Android app is a Play payments violation. The flags
// decide whether the code is in the artifact at all, so the checks below cover
// both the routing and the build wiring that sets them.
//
// The repository root defaults to the working directory; PAYMENT_ISOLATION_ROOT
// overrides it (used by scripts/check-payment-isolation.test.mjs to run the
// check against deliberately broken copies).

const fs = require("fs");
const path = require("path");

const root = process.env.PAYMENT_ISOLATION_ROOT || process.cwd();
const LF = String.fromCharCode(10);
const failures = [];

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function exists(relativePath) {
  return fs.existsSync(path.join(root, relativePath));
}

function stripComments(source) {
  let out = "";
  let rest = source;
  for (;;) {
    const open = rest.indexOf("/*");
    if (open === -1) break;
    const close = rest.indexOf("*/", open + 2);
    if (close === -1) break;
    out += rest.slice(0, open);
    rest = rest.slice(close + 2);
  }
  out += rest;
  return out
    .split(LF)
    .map((line) => {
      const comment = line.indexOf("//");
      return comment === -1 ? line : line.slice(0, comment);
    })
    .join(LF);
}

function walk(dir, onFile) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const relative = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      walk(relative, onFile);
    } else if (/\.(js|jsx|ts|tsx|mjs)$/.test(entry.name) && !/\.test\.(js|mjs)$/.test(entry.name)) {
      onFile(relative);
    }
  }
}

const SOURCE_DIRS = ["frontend/app", "frontend/components", "frontend/features"];

function importsModule(code, moduleName) {
  return code.includes(`"${moduleName}"`) || code.includes(`'${moduleName}'`);
}

// ── 1. Only PaywallGate may reach a processor-specific paywall ──────────────
// TradeLimitDialog imported SmartPaywall directly. That was right when Razorpay
// was the only processor, but once Play Billing shipped, canShowPurchaseUI()
// became true on Android too — where SmartPaywall is aliased to its inert stub,
// so Android users who hit the free limit got an empty dialog. Going through
// PaywallGate is what keeps processor choice in one place.
const PROCESSOR_MODULES = [
  "@/components/SmartPaywall",
  "@/components/PlayBillingPaywall",
  "@/components/AppStorePaywall",
];
const MAY_IMPORT_PROCESSOR = new Set([
  "frontend/components/PaywallGate.js",
  "frontend/components/SmartPaywall.js",
  "frontend/components/SmartPaywall.disabled.js",
  "frontend/components/PlayBillingPaywall.js",
  "frontend/components/PlayBillingPaywall.disabled.js",
  "frontend/components/AppStorePaywall.js",
  "frontend/components/AppStorePaywall.disabled.js",
]);

for (const dir of SOURCE_DIRS) {
  walk(dir, (file) => {
    if (MAY_IMPORT_PROCESSOR.has(file)) return;
    const code = stripComments(read(file));
    for (const moduleName of PROCESSOR_MODULES) {
      if (importsModule(code, moduleName)) {
        failures.push(
          `${file}: imports ${moduleName} directly — route through ` +
          "@/components/PaywallGate so the processor is chosen per platform"
        );
      }
    }
  });
}

// ── 1b. The StoreKit bridge is reachable only from iOS-gated code ───────────
// The App Store paywall makes purchases through it; Settings opens Apple's
// manage-subscriptions sheet with it (gated by showsAppStoreActions + iOS,
// checked in section 5). Any other importer is a new, unreviewed path to an
// Apple purchase surface.
const STOREKIT_MODULE = "@/plugins/EdgeStoreKitPlugin";
const MAY_IMPORT_STOREKIT = new Set([
  "frontend/components/AppStorePaywall.js",
  "frontend/app/settings/page.js",
]);
for (const dir of SOURCE_DIRS) {
  walk(dir, (file) => {
    if (MAY_IMPORT_STOREKIT.has(file)) return;
    if (importsModule(stripComments(read(file)), STOREKIT_MODULE)) {
      failures.push(
        `${file}: imports ${STOREKIT_MODULE} — only AppStorePaywall and the iOS-gated ` +
        "Settings actions may use the StoreKit bridge"
      );
    }
  });
}

// ── 2. PaywallGate must route explicitly, with no fallthrough ──────────────
// The rule lives in paywallRouting.mjs (allowlist, unit-tested); PaywallGate
// only maps its answer onto a component. Both halves are checked so neither can
// quietly grow a default, and each platform must map to ITS processor.
const routing = stripComments(read("frontend/features/premium/utils/paywallRouting.mjs"));
for (const [platform, provider] of [
  ["android", "PROVIDER_PLAY"],
  ["ios", "PROVIDER_APP_STORE"],
  ["web", "PROVIDER_RAZORPAY"],
]) {
  if (!routing.includes(`if (platform === "${platform}") return ${provider};`)) {
    failures.push(
      `frontend/features/premium/utils/paywallRouting.mjs: no explicit ` +
      `\`if (platform === "${platform}") return ${provider};\` — provider routing must be an ` +
      "allowlist mapping each platform to its own processor"
    );
  }
}
const routingReturns = routing
  .split(LF)
  .map((l) => l.trim())
  .filter((l) => l.startsWith("return "));
if (routingReturns[routingReturns.length - 1] !== "return null;") {
  failures.push(
    "frontend/features/premium/utils/paywallRouting.mjs: choosePaywallProvider() must " +
    "end in `return null;` so an unrecognised platform inherits no processor"
  );
}

const gate = stripComments(read("frontend/components/PaywallGate.js"));
if (!gate.includes("choosePaywallProvider(")) {
  failures.push(
    "frontend/components/PaywallGate.js: must route via choosePaywallProvider() rather " +
    "than deciding the processor inline"
  );
}
if (gate.includes("detectNativeAndroid")) {
  failures.push(
    "frontend/components/PaywallGate.js: still uses the Android-or-else check, " +
    "which sent iOS to the Razorpay branch"
  );
}
for (const [provider, component] of [
  ["PROVIDER_PLAY", "PlayPaywall"],
  ["PROVIDER_APP_STORE", "AppStorePaywall"],
  ["PROVIDER_RAZORPAY", "RazorpayPaywall"],
]) {
  if (!gate.includes(`provider === ${provider}`) || !gate.includes(`<${component} `)) {
    failures.push(
      `frontend/components/PaywallGate.js: ${provider} must render <${component}> ` +
      "(each provider maps to exactly its own paywall)"
    );
  }
}
// The last thing it does must be to render nothing.
const gateReturns = gate.split(LF).map((l) => l.trim()).filter((l) => l.startsWith("return "));
if (gateReturns[gateReturns.length - 1] !== "return null;") {
  failures.push(
    "frontend/components/PaywallGate.js: the final return must be `return null;` so " +
    "any unrecognised platform gets no purchase surface"
  );
}

// ── 3. Every paywall must be aliased out when its flag is off ──────────────
const nextConfig = read("frontend/next.config.ts");
for (const [flag, moduleName, stub] of [
  ["paymentsEnabled", "@/components/SmartPaywall", "./components/SmartPaywall.disabled.js"],
  ["playBillingEnabled", "@/components/PlayBillingPaywall", "./components/PlayBillingPaywall.disabled.js"],
  ["appStoreBillingEnabled", "@/components/AppStorePaywall", "./components/AppStorePaywall.disabled.js"],
]) {
  if (!nextConfig.includes(`"${moduleName}": "${stub}"`)) {
    failures.push(
      `frontend/next.config.ts: no resolveAlias "${moduleName}" -> ${stub} — without it the ` +
      "bundler still emits that paywall chunk into every build, flag or not"
    );
  }
  if (!nextConfig.includes(flag)) {
    failures.push(`frontend/next.config.ts: ${flag} is not read, so its alias cannot be conditional`);
  }
  const stubPath = `frontend/components/${path.basename(stub)}`;
  if (!exists(stubPath)) {
    failures.push(`${stubPath}: the inert stub the alias points at is missing`);
  }
}

// ── 4. Mobile builds must pin their flags ──────────────────────────────────
// A shell prefix the operator has to remember is not a last line of defence,
// and frontend/.env carries the web value NEXT_PUBLIC_PAYMENTS_ENABLED=true.
const scripts = JSON.parse(read("frontend/package.json")).scripts || {};
for (const [name, target] of [
  ["android", "android"],
  ["android:sync", "android"],
  ["android:build", "android"],
  ["ios", "ios"],
  ["ios:sync", "ios"],
]) {
  const script = scripts[name];
  if (!script) {
    failures.push(`frontend/package.json: script "${name}" is missing`);
    continue;
  }
  if (!script.includes(`build:mobile:${target}`)) {
    failures.push(
      `frontend/package.json: "${name}" must build via build:mobile:${target}, which pins ` +
      "that target's payment flags, not a bare build:mobile"
    );
  }
}
for (const target of ["android", "ios"]) {
  const script = scripts[`build:mobile:${target}`];
  if (!script || !script.includes(`build-mobile.mjs ${target}`)) {
    failures.push(
      `frontend/package.json: "build:mobile:${target}" must run scripts/build-mobile.mjs ${target}`
    );
  }
}

// The pinned values themselves: exactly one processor per mobile target.
const buildMobile = stripComments(read("frontend/scripts/build-mobile.mjs"));
const EXPECTED_PINS = {
  android: { NEXT_PUBLIC_PAYMENTS_ENABLED: "false", NEXT_PUBLIC_PLAY_BILLING_ENABLED: "true", NEXT_PUBLIC_APP_STORE_BILLING_ENABLED: "false" },
  ios: { NEXT_PUBLIC_PAYMENTS_ENABLED: "false", NEXT_PUBLIC_PLAY_BILLING_ENABLED: "false", NEXT_PUBLIC_APP_STORE_BILLING_ENABLED: "true" },
};
for (const [target, pins] of Object.entries(EXPECTED_PINS)) {
  const start = buildMobile.indexOf(`${target}: {`);
  const end = start === -1 ? -1 : buildMobile.indexOf("}", start);
  const block = start === -1 || end === -1 ? "" : buildMobile.slice(start, end);
  if (!block) {
    failures.push(`frontend/scripts/build-mobile.mjs: no TARGETS.${target} block pinning the payment flags`);
    continue;
  }
  for (const [flag, value] of Object.entries(pins)) {
    if (!block.includes(`${flag}: "${value}"`)) {
      failures.push(
        `frontend/scripts/build-mobile.mjs: TARGETS.${target} must pin ${flag}: "${value}" ` +
        `(${target} ships exactly one purchase mechanism)`
      );
    }
  }
}

// ── 5. Store management links need a platform vote ────────────────────────
// PLAY_MANAGE_URL opens play.google.com and the StoreKit manage sheet is
// Apple's. A subscriber opens the same account on every platform, so the
// provider alone must not decide whether to offer either.
const subscriptionCard = stripComments(read("frontend/features/premium/utils/subscriptionCard.mjs"));
if (!subscriptionCard.includes("platformAllowsPlayActions")) {
  failures.push(
    "frontend/features/premium/utils/subscriptionCard.mjs: showsPlayActions must take a " +
    "platform argument — provider === \"google_play\" alone would offer an external " +
    "purchase-management link on iOS"
  );
}
if (!/export function showsAppStoreActions\(subscription, isPremium, platformIsIOS\)/.test(subscriptionCard)) {
  failures.push(
    "frontend/features/premium/utils/subscriptionCard.mjs: showsAppStoreActions must take a " +
    "platform argument — provider === \"app_store\" alone would offer Apple's sheet on Android/web"
  );
}
const settings = stripComments(read("frontend/app/settings/page.js"));
if (!settings.includes("showsPlayActions(subscription, profile?.isPremium, isAndroidNative())")) {
  failures.push(
    "frontend/app/settings/page.js: showsPlayActions must be passed isAndroidNative()"
  );
}
if (!settings.includes("showsAppStoreActions(subscription, profile?.isPremium, isIOSNative())")) {
  failures.push(
    "frontend/app/settings/page.js: showsAppStoreActions must be passed isIOSNative()"
  );
}

// ── 6. Each processor stays on its own platform at runtime ────────────────
const payments = stripComments(read("frontend/config/payments.js"));
for (const [expression, message] of [
  ["PAYMENTS_ENABLED && !isNativePlatform()", "canShowRazorpayCheckout() must require BOTH the web payment flag AND a non-native platform"],
  ["PLAY_BILLING_ENABLED && isNativeAndroid()", "canShowPlayBilling() must require BOTH the Play flag AND native Android"],
  ["APP_STORE_BILLING_ENABLED && isNativeIOS()", "canShowAppStoreBilling() must require BOTH the App Store flag AND native iOS"],
  ["canShowRazorpayCheckout() || canShowPlayBilling() || canShowAppStoreBilling()", "canShowPurchaseUI() must be the union of exactly the three platform-gated checks"],
]) {
  if (!payments.includes(expression)) {
    failures.push(`frontend/config/payments.js: ${message}`);
  }
}

if (failures.length) {
  console.error("Payment isolation check failed:");
  failures.forEach((failure) => console.error(`- ${failure}`));
  process.exit(1);
}

console.log(
  "Payment isolation check passed (web -> Razorpay, Android -> Play Billing, iOS -> Apple In-App Purchase)."
);
