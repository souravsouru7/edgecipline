// Edgecipline design-system guardrails (CLAUDE.md). Inline ESLint plugin.
//   ec/no-hex-colour     hex colours in strings → use var(--ec-*)
//   ec/no-legacy-token   var(--lg-*) / var(--color-*) → use var(--ec-*)
//   ec/no-outline-none   outline: none / 0 → keep a visible focus ring
//   ec/no-raw-button     <button> outside the UI kit → use ui/Button
// New files get these as errors; files listed in baseline.json (the code
// that existed when the rules landed) get warnings until they are cleaned.

const HEX = /(^|[^&\w])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])/;
const LEGACY = /var\(\s*--(?:lg|color)-/;
const OUTLINE_CSS = /outline\s*:\s*(?:none|0)\b/;

function stringParts(node) {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateElement") return node.value.raw;
  return null;
}

// Strings that are not styling: hrefs/ids/anchors and import paths.
function isNonStyleContext(node) {
  const p = node.parent;
  if (!p) return false;
  if (p.type === "ImportDeclaration" || p.type === "ExportNamedDeclaration" || p.type === "ExportAllDeclaration") return true;
  if (p.type === "JSXAttribute" && ["href", "id", "htmlFor", "key", "to"].includes(p.name?.name)) return true;
  return false;
}

function textRule(regex, message) {
  return {
    meta: { type: "problem", schema: [], messages: { bad: message } },
    create(context) {
      const check = (node) => {
        const text = stringParts(node);
        if (text == null || isNonStyleContext(node)) return;
        if (regex.test(text)) context.report({ node, messageId: "bad" });
      };
      return { Literal: check, TemplateElement: check };
    },
  };
}

const noOutlineNone = {
  meta: { type: "problem", schema: [], messages: { bad: "Don't remove the focus outline. The global :focus-visible ring (design-system.css) needs it." } },
  create(context) {
    return {
      Property(node) {
        const key = node.key?.name ?? node.key?.value;
        if (key !== "outline") return;
        const v = node.value;
        if (v?.type === "Literal" && (v.value === "none" || v.value === 0 || v.value === "0")) {
          context.report({ node, messageId: "bad" });
        }
      },
      TemplateElement(node) {
        if (OUTLINE_CSS.test(node.value.raw) && !/focus-visible/.test(node.value.raw)) {
          context.report({ node, messageId: "bad" });
        }
      },
    };
  },
};

const noRawButton = {
  meta: { type: "suggestion", schema: [], messages: { bad: "Use Button from @/features/shared/components/ui instead of a raw <button>." } },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name?.type === "JSXIdentifier" && node.name.name === "button") {
          context.report({ node, messageId: "bad" });
        }
      },
    };
  },
};

export const RULES = ["no-hex-colour", "no-legacy-token", "no-outline-none", "no-raw-button"];

const plugin = {
  meta: { name: "eslint-plugin-ec" },
  rules: {
    "no-hex-colour": textRule(HEX, "No hex colours. Use a var(--ec-*) token."),
    "no-legacy-token": textRule(LEGACY, "No var(--lg-*) or var(--color-*). Use a var(--ec-*) token."),
    "no-outline-none": noOutlineNone,
    "no-raw-button": noRawButton,
  },
};

export default plugin;
