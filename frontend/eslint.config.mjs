import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { readFileSync } from "node:fs";
import ec, { RULES as EC_RULES } from "./eslint-rules/index.mjs";

// Files that already broke the design rules when they landed: warnings, not
// errors, until cleaned (then remove them from the list). Everything else,
// including every new file, gets errors. Regenerate: see eslint-rules/README.md.
const ecBaseline = JSON.parse(readFileSync(new URL("./eslint-rules/baseline.json", import.meta.url), "utf8"));

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Capacitor copies the built export into the native projects. Linting
    // those minified chunks produced ~44,000 phantom problems that buried the
    // real ones — every finding came from generated code we do not author.
    "android/app/src/main/assets/public/**",
    "ios/App/App/public/**",
    // Native build output.
    "android/app/build/**",
    "ios/App/Pods/**",
  ]),
  // Mobile layout guardrails for the consumer app (the admin console is
  // desktop-only and pruned from the mobile bundle, so it is exempt).
  //   - no inline font size below 11px: illegible on 360dp phones and
  //     ignores the Android font-scale setting; use var(--fs-2xs) and up.
  //   - no hard-coded two/three-column grids: they overflow at 320px and
  //     under 200% font scale; use repeat(auto-fit, minmax(..., 1fr)).
  {
    files: ["app/**/*.{js,jsx,tsx}", "features/**/*.{js,jsx,tsx}", "components/**/*.{js,jsx,tsx}"],
    ignores: ["app/admin/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Property[key.name='fontSize'] > Literal[value<11][value>0]",
          message: "Font sizes below 11px are not allowed on mobile screens; use var(--fs-2xs) or larger.",
        },
        {
          selector: "Property[key.name='gridTemplateColumns'] > Literal[value=/^(1fr ){1,2}1fr$/]",
          message: "Use repeat(auto-fit, minmax(<min>px, 1fr)) instead of a fixed 1fr 1fr grid so 320px phones and large font scales reflow.",
        },
      ],
    },
  },
  // Design-system guardrails (CLAUDE.md): tokens only, no outline:none, kit buttons.
  {
    files: ["app/**/*.{js,jsx,ts,tsx}", "features/**/*.{js,jsx,ts,tsx}", "components/**/*.{js,jsx,ts,tsx}"],
    ignores: ["app/admin/**", "components/Admin*", "**/*.test.*"],
    plugins: { ec },
    rules: Object.fromEntries(EC_RULES.map((r) => [`ec/${r}`, "error"])),
  },
  { files: ["features/shared/components/ui/**"], rules: { "ec/no-raw-button": "off" } },
  ...EC_RULES.filter((r) => ecBaseline[r]?.length).map((r) => ({
    files: ecBaseline[r],
    rules: { [`ec/${r}`]: "warn" },
  })),
]);

export default eslintConfig;
