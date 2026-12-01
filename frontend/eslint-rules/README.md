# Design-system lint rules

Enforce CLAUDE.md in code review's place.

| Rule | Blocks |
|---|---|
| `ec/no-hex-colour` | hex colours in JS/JSX strings |
| `ec/no-legacy-token` | `var(--lg-*)`, `var(--color-*)` |
| `ec/no-outline-none` | `outline: none` / `0` |
| `ec/no-raw-button` | `<button>` outside `features/shared/components/ui` |

CSS files: `npm run lint:css` (stylelint, `.stylelintrc.json`): hex colours, old tokens, `outline: none`.

**New files get errors. Existing files get warnings.** The existing files are listed in
`baseline.json` (ESLint) and in the `overrides` of `.stylelintrc.json` (CSS). When you clean a
file, delete it from the list so it is held to errors from then on. Never add a file to the list.
