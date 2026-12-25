const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const repoRoot = path.resolve(__dirname, "..");

const trackedFiles = execFileSync("git", ["ls-files", "-z"], {
  cwd: repoRoot,
  encoding: "utf8",
})
  .split("\0")
  .filter(Boolean);

const blockedPathPatterns = [
  /(^|\/)\.env(\..*)?$/i,
  /(^|\/)logs?\//i,
  /\.log$/i,
  /(^|\/)(tmp|temp|cache|artifacts|uploads|backups|scratch|reports)\//i,
  /\.(apk|aab|ipa|tsbuildinfo)$/i,
  /\.(jks|keystore|p12|pfx)$/i,
  /(^|\/)(local|keystore)\.properties$/i,
  /(^|\/)android\.zip$/i,
  /uri_output\.txt$/i,
];

const allowedPathPatterns = [
  /(^|\/)\.env\.example$/i,
  /(^|\/)backend\/\.env\.example$/i,
  /(^|\/)frontend\/\.env\.example$/i,
  /(^|\/)backend\/load-tests\//i,
  /(^|\/)backend\/__tests__\//i,
  /(^|\/)backend\/tests\//i,
];

// Source folders whose name looks like a generated one. Only the folder-name
// rule is skipped: their contents are still scanned for secrets.
const sourcePathPatterns = [
  /^frontend\/features\/reports\/[^/]+\.(mjs|js|jsx|css)$/,
];

const secretPatterns = [
  { name: "MongoDB URI with credentials", pattern: /mongodb(?:\+srv)?:\/\/[^:\s]+:[^@\s]+@/i },
  { name: "Cloudinary URL", pattern: /cloudinary:\/\/[^:\s]+:[^@\s]+@/i },
  { name: "Google API key", pattern: /AIza[0-9A-Za-z_-]{20,}/ },
  { name: "OpenAI API key", pattern: /sk-[A-Za-z0-9_-]{20,}/ },
  { name: "Private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  {
    name: "Android signing password",
    pattern: /\b(?:storePassword|keyPassword|MYAPP_RELEASE_(?:STORE|KEY)_PASSWORD)\s*=\s*(?!replace_|<|$)\S+/i,
  },
  { name: "Razorpay test key fallback", pattern: /\brzp_test_[0-9A-Za-z]+\b/ },
  {
    name: "Assigned secret-like value",
    pattern:
      /\b(?:JWT_SECRET|ADMIN_JWT_SECRET|GEMINI_API_KEY|CLOUD_API_SECRET|CLOUDINARY_API_SECRET|MONGO_URI|REDIS_URL|SMTP_PASS|SMTP_PASSWORD|RAZORPAY_KEY_SECRET|RESEND_API_KEY|SENTRY_AUTH_TOKEN)\s*[:=]\s*["'](?!your_|REPLACE_|<|$)[^"',]+["']/i,
  },
];

function isAllowed(file) {
  const normalized = file.replace(/\\/g, "/");
  return allowedPathPatterns.some((pattern) => pattern.test(normalized));
}

function isBlockedPath(file) {
  const normalized = file.replace(/\\/g, "/");
  if (sourcePathPatterns.some((pattern) => pattern.test(normalized))) return false;
  return blockedPathPatterns.some((pattern) => pattern.test(normalized)) && !isAllowed(file);
}

function isProbablyBinary(buffer) {
  return buffer.includes(0);
}

const findings = [];

for (const file of trackedFiles) {
  if (isBlockedPath(file)) {
    findings.push(`${file}: blocked sensitive/generated path`);
    continue;
  }

  const fullPath = path.join(repoRoot, file);
  if (!fs.existsSync(fullPath)) {
    continue;
  }
  const buffer = fs.readFileSync(fullPath);
  if (isProbablyBinary(buffer)) {
    continue;
  }

  const content = buffer.toString("utf8");
  if (isAllowed(file)) {
    continue;
  }

  for (const { name, pattern } of secretPatterns) {
    const match = content.match(pattern);
    if (match) {
      const before = content.slice(0, match.index);
      const line = before.split(/\r?\n/).length;
      findings.push(`${file}:${line}: ${name}`);
    }
  }
}

if (findings.length) {
  console.error("Security scan failed:");
  for (const finding of findings) {
    console.error(`- ${finding}`);
  }
  process.exit(1);
}

console.log("Security scan passed.");
