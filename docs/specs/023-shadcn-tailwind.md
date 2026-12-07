# Spec 023: the web UI on shadcn/ui and Tailwind

## 1. Goal

The web app was written from scratch: 93 components, 18 CSS-module files (2,358 lines), raw `<button>`, `<input>`, `<select>` and `<dialog>` elements and a hand-built tabs widget. Tomer's decision (7 Dec 2026): use the common components an engineer expects to find, shadcn/ui, and one styling system, Tailwind, and keep the look and the layout exactly as they are. After this spec there is no CSS module left, every control is a shadcn component, and a visitor cannot tell the difference.

Implements `docs/spec.md` section 4 (web UI). Requirements: W-1 to W-12, I-1 to I-5, I-13, NF-28 unchanged in behaviour. No API, contract, catalogue or copy change.

```mermaid
flowchart LR
    TJ[docs/design/tokens.json] -->|scripts/build-tokens.mjs, unchanged| TC[src/styles/tokens.css<br/>our CSS variables]
    TC --> TH[globals.css: Tailwind theme<br/>and shadcn variables point at ours]
    TH --> UI[src/components/ui<br/>shadcn components]
    TH --> TW[Tailwind classes in our components]
    UI --> P[pages]
    TW --> P
```

Four parts, one PR each:

| Part | Scope | Branch | Order |
|---|---|---|---|
| **023a** | Tailwind and shadcn set up; the theme; `components/ui`; the shell and shared folders: `app/[locale]/layout`, `not-found`, `header`, `form`, `errors`, `text`, `session`, `disclosure` | `feat/023a-shadcn-foundation` | first, alone |
| **023b** | Public pages: `home`, `card`, `badges`, `find`, `chat`, `listing`, `auction`, `questions` | `feat/023b-shadcn-public` | after 023a, in parallel with 023c |
| **023c** | Account and seller pages: `auth`, `me`, `sell`, `seller` | `feat/023c-shadcn-seller` | after 023a, in parallel with 023b |
| **023d** | Remove what is left: any remaining CSS module, unused globals, the checks of TW-9 switched from warning to failing | `feat/023d-shadcn-cleanup` | last |

023b and 023c do not edit `components/ui`, the theme or the folders of 023a. If one of them needs a shadcn component that 023a did not add, it adds that one file with the CLI and says so in the PR; if both add the same file, the second PR takes the first's copy.

## 2. Dependencies approved by this spec

`tailwindcss` and `@tailwindcss/postcss` (version 4), the packages `shadcn init` adds for the chosen style (`radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge`, `tw-animate-css`), and the `shadcn` CLI as a dev tool. `lucide-react` is already in. Anything else is an escalation. Read the current shadcn and Tailwind documentation before starting: both changed in 2026, and `web/AGENTS.md` says the same about Next.js.

## 3. Functional requirements

**Set-up (023a)**

- **TW-1** Tailwind 4 through PostCSS, configured in CSS (`globals.css`), no JavaScript config file unless the tooling requires one. `components.json` is committed, with right-to-left support switched on if the CLI offers it.
- **TW-2** `docs/design/tokens.json` stays the only place a colour, space, radius or font is defined, and `scripts/build-tokens.mjs` keeps generating `src/styles/tokens.css`. The Tailwind theme and shadcn's variables are defined from our variables, never from literal values:

  | shadcn variable | Our token |
  |---|---|
  | `background` | `surface-0` |
  | `card`, `popover` | `surface-1` |
  | `muted`, `secondary`, `accent` | `surface-2` |
  | `foreground` and each `*-foreground` on a surface | `ink` |
  | `muted-foreground` | `ink-muted` |
  | `border` | `line` |
  | `input`, `ring` | `line-strong` |
  | `primary` / `primary-foreground` | `brand` / `on-brand` |
  | `destructive` | `flag` |
  | `radius` | `radius-md` |

  Our own names (`verified`, `model`, `seller`, `flag` and their tints, `surface-*`, `ink-muted`, `line-strong`, the three font families, the spacing steps) are also exposed as theme values, so a class such as `bg-verified-tint` or `font-mono` exists.
- **TW-3** The site stays dark only (spec 020): one set of values, no theme switch, no `dark:` variants.
- **TW-4** `src/components/ui/` holds the shadcn components, added by the CLI. They are changed only where the design rules require it (no shadows, hairline borders: `docs/design/README.md` principle 5) or for right-to-left; each such change is listed in the PR.

**Components (all parts)**

- **TW-5** Every control uses its shadcn component:

  | Today | Becomes |
  |---|---|
  | `<button>` and link-styled buttons | `Button` (variants for primary, secondary, quiet, destructive) |
  | `<input>`, `<textarea>`, `<select>`, their labels and error lines | `Input`, `Textarea`, `Select` or `NativeSelect`, `Label`, and the shadcn field pattern |
  | the language tabs of the sell form | `Tabs` |
  | `<dialog>` (photo gallery) | `Dialog` |
  | the account menu | `DropdownMenu` |
  | `<details>` and the hand-built disclosure | `Collapsible` or `Accordion` |
  | cards and panels | `Card` |
  | status pills, badge chips, "recommended" tags | `Badge` |
  | notices, warnings, the draft strip, error boxes | `Alert` |
  | loading lines | `Skeleton` |
  | tables (specs, bid history) | `Table` |

  The three trust badges with their shield shapes stay our own component, built from these parts.
- **TW-6** Every layout and style rule now in a CSS module is expressed as Tailwind classes on the component. Repeated groups of classes become a small component or a `cva` variant, not a new CSS file.
- **TW-7** Direction: only logical utilities (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`, `text-start`, `text-end`, `rounded-s-`, `rounded-e-`). No `ml-`, `mr-`, `pl-`, `pr-`, `left-`, `right-`, `text-left`, `text-right` (I-3). Radix components get the page's direction.
- **TW-8** No literal colour, and no arbitrary value where a token exists: no `#hex`, no `rgb(`, no `bg-[...]` or `text-[...]` holding a colour.
- **TW-9** A check in the web CI job (a script beside `check:catalogues`) fails on a physical-direction utility (TW-7), on a literal colour (TW-8), and, from 023d, on any `*.module.css` file under `web/src`.

**Unchanged (all parts)**

- **TW-10** The look and the layout do not change: the same structure, spacing, type, colours and breakpoints on every page, in both locales. Where a shadcn default differs from today's look (height, radius, focus ring, font weight), the component is themed to today's look, not the page to the default.
- **TW-11** Behaviour does not change: every route, form, error, keyboard path and message key works as today. Catalogues are edited only if a component needs a new accessible name.
- **TW-12** Accessibility does not get worse: the axe checks in the Playwright suite pass, focus is visible on every control, and every control keeps its accessible name.

## 4. Non-functional requirements

| | |
|---|---|
| Tests | Vitest and Playwright stay green in every part. A test changes only where it selected by class name or by an element that a shadcn component replaces; it then selects by role or name. No test is deleted without its replacement |
| Visual check | Each part runs the comparison of section 6 and reports it in the PR |
| Size | First-load JavaScript of the home page grows by at most 45 kB gzipped against `main` before 023a (reported from `next build` in 023a and again in 023d) |
| Main stays working | After each part merges, the site is complete and usable: pages not yet moved keep their CSS modules until their part |
| Readability | The CLAUDE.md "code a human can read" section applies. A `className` longer than about 12 utilities is a sign that a component or variant is missing |

## 5. Interfaces

None outside `web/`. Inside it: `web/components.json`, `web/postcss.config.mjs`, `web/src/components/ui/*`, `web/src/lib/utils.ts` (`cn`), and a new script `check:styles` wired into the web CI job.

## 6. Visual comparison

A Playwright script, run locally and not part of CI, screenshots these states against the mock API on `main` and on the branch, in `he` and `en`, at 1280 and 390 pixels wide: home with listings; home empty; a live car page; a closed car page; the find results; sign-in; the sell form after a plate lookup with generated text; a draft's page; a `check_failed` draft; my listings; my bids; not found.

The PR lists the share of differing pixels for each. A state above 1% is either fixed or explained in the PR with the reason (for example a focus ring that is now visible).

## 7. Acceptance criteria

**023a**
- **AC-1** `next build`, lint, typecheck, Vitest and Playwright pass.
- **AC-2** `globals.css` defines every shadcn variable of TW-2 from our variables; a test fails if one holds a literal colour.
- **AC-3** Changing a colour in `docs/design/tokens.json` and running `npm run tokens` changes it in a shadcn `Button` and in a Tailwind class, with no other edit (shown once in the PR, not committed).
- **AC-4** The header, the account menu, the language switch, the shared form field, the error box and the not-found page use shadcn components and have no CSS module.
- **AC-5** `check:styles` exists, runs in CI, and fails on a planted `ml-4` and on a planted `#fff` (unit-tested with fixtures).
- **AC-6** The comparison of section 6 for the shell: the header and not-found in both locales and widths.
- **AC-7** The home page's first-load JavaScript, before and after, is in the PR.

**023b and 023c**
- **AC-8** Every component in the part's folders has no CSS module and uses the components of TW-5.
- **AC-9** The part's states in section 6 are compared and reported.
- **AC-10** Vitest and Playwright pass; changed selectors are listed in the PR.
- **AC-11** Keyboard: 023b, the gallery dialog opens, traps focus and closes with Escape; 023c, the language tabs of the sell form move with the arrow keys and the account menu closes with Escape.
- **AC-12** In Hebrew the Radix parts open on the correct side (menu, select, dialog close button).

**023d**
- **AC-13** No `*.module.css` under `web/src`; `check:styles` fails if one is added.
- **AC-14** `globals.css` holds only the Tailwind import, the token import, the theme and base rules that cannot be utilities.
- **AC-15** The full comparison of section 6 against `main` from before 023a, and the final first-load size.

**Real check, by the Architect after 023d deploys**
- **AC-16** Tomer looks at the deployed site in both languages and accepts that it looks and behaves as before.

## 8. Out of scope

- Any change to look, layout, copy, routes or behaviour. A flaw noticed on the way is reported, not fixed here.
- A light theme.
- Refreshing `docs/design/` from the design system (a separate open item in `docs/status.md`).
- Visual regression tests in CI.

## 9. Open decisions left to the Builder

The shadcn style and base colour chosen at `init` (it is overridden by TW-2 anyway); `Select` or `NativeSelect` per field; `Collapsible` or `Accordion`; how the trust-badge shields are composed; where a repeated class group becomes a component.

## 10. Decided in review

Built in PRs #118 (023a), #120 (023c), #121 (023b) and #122 (023d), 7 and 8 Dec 2026.

- **`cn` 0.5.2** is an approved dependency: shadcn's own package for joining class names (#118).
- **`input` maps to `line-strong`**, not `line` as TW-2 first said: form controls had a `line-strong` border before this spec (#122).
- **Kept as they are, not shadcn:** the car's specs stay a `<dl>`; the filter panel, the sort menu, the badge tile panel and the price bar panel keep `useDisclosure`; the filter chips are plain classes; the upload progress is a native `<progress>`.
- **Changed kind, same look:** the draft strip is a `Card`; a badge row is a Radix `Collapsible`; the photo viewer is a `Dialog` with a `full-window` variant; the account menu is a Radix menu (arrow keys move, Tab closes).
- **Size:** the signed-in account menu is loaded with `next/dynamic`, because its Radix menu was in every page's first load. `/he` signed out: 208.7 kB before the spec, 224.8 kB after, limit 253.7 kB.
- **Wordmark:** Archivo 800 in both locales (#119), a fix to match `docs/design/`, and the only visual difference above 1% against the build before the spec (the two header states).
- **Reported, not fixed:** at 1280 by 800 an open badge tile's panel slides under the floating chat bar.
- **AC-16 is open:** Tomer looks at the deployed site.
