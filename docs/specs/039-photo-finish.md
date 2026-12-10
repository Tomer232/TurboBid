# 039: Photo Finish restyle of the web app

## 1. Goal

Ship the Photo Finish look (cream paper, ink, vermilion brand rule, lilac for the agent, Barlow Condensed / Barlow / Heebo / IBM Plex Mono, editorial masthead) to every page of the live web app. It is a visual-only change: routes, API calls, auth, session handling, auction rules and every user flow behave exactly as on `main` today.

The work already exists as the local branch `candidate/photo-finish` (`3a30efd`, based on `fd296af`), reviewed by Tomer on a local build. This spec covers bringing it onto current `main` (which since added 038's owner-count chip) and shipping it.

Implements `docs/spec.md` section on the web UI. Requirements: W-1 to W-13, I-1 to I-5, I-13. No requirement changes.

```mermaid
flowchart LR
    C["candidate/photo-finish<br/>3a30efd (on fd296af)"] --> B["feat/039-photo-finish<br/>on origin/main 29f3951"]
    M["main: 038 owner chip<br/>FilterChips, types.ts, catalogues"] --> B
    B --> PR["PR: web restyle + docs/design refresh"] --> D["deploy to EC2"]
```

## 2. Functional requirements

- **PF-1** The theme tokens, fonts, header/masthead and component styling from `candidate/photo-finish` apply to every route in both locales: home (floor, search, filters, sort, pagination, featured), listing page (gallery, auction, bids, badges, evidence, questions, answers, seller replies), sign-in and registration, sell (chat and form flows), my listings, my bids, account menu, not-found and error pages.
- **PF-2** No behaviour change. Every route, link target, API call, request and response shape, auth check, form validation and error message stays as on `main`. `contracts/openapi/` is untouched.
- **PF-3** 038's owner-count chip ("First hand" / "יד ראשונה", "Up to {count} owners" / "עד יד {count}") renders in the Photo Finish chip style and stays removable like every other chip (HM-15, 038 OC-6).
- **PF-4** The home artwork (`web/public/brand/model-study-q3.webp`) is labelled on the page as concept imagery in both locales, and never appears in place of a listing's own photos. Listing cards, featured cars and galleries use only the listing's photos.
- **PF-5** Fonts are bundled with the app (no new runtime network call to a font host) and their OFL licences ship next to them.
- **PF-6** `docs/design/README.md` and `docs/design/tokens.json` describe the shipped Photo Finish theme, replacing the US-era copy. The design-reference folder `docs/design/proposals/` is not committed.
- **PF-7** Hebrew is laid out right-to-left and English left-to-right on every page; model names, prices and plates stay isolated as on `main`.

## 3. NFR

| | |
|---|---|
| Layout | No horizontal page scroll at 390 px and 1440 px on any page in PF-1. The pinned AI input stays visible and usable at 390 px |
| Accessibility | Text contrast at least 4.5:1 on its background (3:1 for 24 px and larger, control borders and focus rings). Visible focus ring on every interactive element. Badges keep a label or marker, not colour alone |
| Performance | No new runtime dependency. Bundled font files total under 1 MB. The home artwork is a single WebP under 250 KB |
| Failure | A missing listing photo still shows the existing placeholder, never the concept artwork |

## 4. Interfaces

None. No endpoint, event, table or contract change. Files: `web/` (styles, components, fonts, catalogues for new UI copy), `docs/design/`, `CHANGELOG.md`.

## 5. Acceptance criteria

1. **AC-1** (PF-2) `npm run build`, `lint`, `typecheck`, `test`, `check:catalogues`, `check:styles` and the Playwright e2e suite (`npm run e2e`, API mocked) all pass in CI. Existing e2e tests are changed only where a selector or copy for a restyled element changed, and each such change is listed in the PR.
2. **AC-2** (PF-3) A unit or e2e test shows the owner chip for `max_owners` 1 and 2 in both locales and that removing it clears the filter (038's tests keep passing unchanged or with selector-only edits).
3. **AC-3** (PF-4) A test shows the concept-imagery caption next to the home artwork in Hebrew and English, and the listing page gallery renders the listing's photos, not the artwork.
4. **AC-4** (PF-1, PF-7, NFR layout) The PR includes screenshots of home, the listing page, sign-in and sell at 390 px and 1440 px in both locales, taken from the rebased branch (the visual capture script is fine).
5. **AC-5** (PF-6) `docs/design/` holds the Photo Finish README and tokens, and `web/scripts/build-tokens.mjs` generates the CSS from that `tokens.json`.
6. **AC-6** (live, run by the Architect after deploy) On https://turbobid.oz-ai.click, in Hebrew and English at desktop and phone width: home, the Audi listing, sign-in, sell, my listings and my bids load in the new look and each flow on them still completes (search, open listing, ask, sign in, start a sale, view own listings and bids).

## 6. Out of scope

- Any new feature, route or copy beyond the labels the restyle needs.
- Dark theme. Photo Finish ships the paper variant only.
- Updating the design-system artifact on claude.ai (the repo copy is now ahead of it; tracked in `docs/status.md`).
- Backend services.

## 7. Open decisions left to the Builder

- Rebase or merge `candidate/photo-finish` onto `origin/main`; either is fine if the history reads well.
- How to resolve the FilterChips conflict, as long as PF-3 holds.
