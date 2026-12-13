# 056 · Wednesday live demo release brief

[Overall next steps and open discussion](../../next-steps.md) · Use **Demo A–M** for these assignments. The separate seller-view proposal also uses the number 056.

**Dispatch update, 13 December.** Use [059](../059-home-and-selling.md) for the nine revised interactions. Demo C and K are acceptance references for 059H and 059E–I respectively. Do not dispatch those two as duplicate implementations. Demo J1/J2 own gallery admission. Demo B/D own Google and guest private answers. Keep the remaining demo assignments and test targets. [Dispatch order](../../next-steps.md) and [ADR 015](../../adr/015-demo-contracts.md) supersede the older sequence and proposed interfaces below. Include the entire 061 redesign before Wednesday and repeat M on that revision.

**Planning only · 13 December 2026 · baseline 2262abe · target Wednesday 16 December**

**The pass condition.** Someone scans the QR code, looks up their own car or asks a private question and sees the Audi go live. Two people bid. Everyone sees the same price change on the actual website. A third person can publish a genuine listing independently. The presentation still works if nobody brings photos.

[Requirements and traceability](requirements.md) · [15-minute rehearsal](rehearsal.md) · [Release tests](M-release-tests.md)

## Product decisions

Tomer confirmed 15–20 minutes, approximately 20 and at most 30 audience members, the ordinary product shared from a laptop, and the Audi as the central listing. Phone sharing is optional. All visitors see quiet new-listing announcements by default. One optional free-text answer narrows them. Everyone can inspect a plate and privately ask about a live car. Sign-in is required to sell, bid, publish a question or contact the seller. Add Google alongside email. Preserve explicit confirmation. Every gallery image must be reviewed. Require an identifiable exterior and treat unclear evidence honestly.

```mermaid
flowchart TD
    QR[QR to ordinary home] --> Browse[Browse and ask privately]
    QR --> Plate[Look up my car]
    QR --> Alerts[All new listings by default]
    Alerts --> Watch[Optional one-question watch]
    Plate --> Sell[Sell this car]
    Sell --> Auth[Google or email]
    Auth --> Draft[Resume draft and add photos]
    Draft --> Check[Photo admission and evidence checks]
    Check --> Live[First publication]
    Live --> Banner[Eligible visitors see banner]
    Alerts --> Banner
    Watch --> Banner
    Banner --> Auction[Ordinary live auction]
    Browse --> Auction
    Auction --> Bid[Sign in if needed and confirm amount]
    Bid --> Accepted[Server commits accepted bid]
    Accepted --> Price[All viewers see price and 500 ms pulse]
```

## What is already there

The development checkout used for planning was older than the deployed code. These paths refer to **origin/main at 2262abe**, the successful [Deploy run](https://github.com/Tomer232/TurboBid/actions/runs/49080945668). Start future work from refreshed main. Read the matching CLAUDE.md, docs/requirements.md, docs/spec.md and docs/status.md. The 13 December read-only check found both health routes and /he and /en responding 200. No live write or new AI test was made for this brief.

| Area | Confirmed baseline | Gap |
|---|---|---|
| Buyer | Guest browse, search, public Q&A reading, bilingual conversation, signed questions and seller relay, deterministic auction answers | Guest private answers, one-question watch, shared-network capacity |
| Account | Email, display name, password, signed sessions, account notifications | Google and explicit return to a protected action |
| Sell | Public registry endpoint, plate-first chat, form, drafts, generated listing text, required photo, optional evidence and badges | Public car-first journey, no-photo exit, simpler guidance, robust phone uploads |
| Gallery | Up to 8 JPG/PNG at 5 MiB each. One aggregate colour observation. Public visibility follows listing status. | Individual identity/consistency decisions and safe staging on live edits |
| Auction | Server-side row locking, ₪500 increment, exact confirmation and ₪5M cap. Detail refreshes every 5 s. | Pushed committed changes, cross-view reconciliation, price animation and late arrival handling |
| Demo | Public Q3 observed with registry body `פנאי-שטח` mapped to `suv`. Existing auction ends Tuesday unless state changes. | Confirm closure, evidence and host accounts. Use “SUV” alone for a reliable category watch. |
| Reliability | Existing automated suites and a prior live evaluation | New integrated run, Google and physical devices, 30-person test, measured AI regression gates |

## Dispatch one linked brief per Builder

Each row is one bounded assignment, one branch, one PR and its tests. The order below is a dispatch guide. **Dependencies must be integrated before dependent work starts.** A shared service, generated contract, migration sequence, locale catalog or UI component is an exclusive edit area. Keep a single writer for it. Independent test design and read-only audits can proceed at once. No agent is asked to implement the whole release.

| ID and assignment | Main write area | Start after | Proof |
|---|---|---|---|
| [A · Shared Wi-Fi](A-guest-capacity.md) | Listing quota logic and deploy settings | Local ceilings in ADR 015. Budget review before live activation | A1–4 |
| [B · Google and return intent](B-google.md) | Listing identity, auth UI, config | A for shared listing changes | B1–4 |
| [C · Public plate card](C-plate-preview.md) | Tests for 059H only | A, B and 059G | C1–4 |
| [D · Private guest AI](D-guest-questions.md) | Listing questions and web conversation | A, B, E | D1–5 |
| [E · AI reliability](E-ai-reliability.md) | Agent safeguards and evaluation | Baseline, repeat against D | E1–16 |
| [F · Live event delivery](F-live-events.md) | Listing publication, auction, stream, proxy | ADR 015 defines the shared fields | F1–4 |
| [G · Bid experience](G-bid-experience.md) | Shared web feed, auction, cards | F, B | G1–4 |
| [H · New listings](H-new-listings.md) | App shell and recent listings | G | H1–4 |
| [I · One-question watch](I-preferences.md) | Find contract and preference UI | A, H | I1–6 |
| [J1 · Photo evidence](J1-photo-evidence.md) | Agent vision and internal schema | E for shared agent changes | J1.1–7 |
| [J2 · Gallery gate](J2-gallery-gate.md) | Listing, worker, staging and public readers | J1, F | J2.1–4 |
| [K · Seller experience](K-selling.md) | Tests for 059E–I only | B, 059H, J2 | K1–5 |
| [L · Control and copy audit](L-interface-audit.md) | Web and locales | Inventory now, edit after web packages | L1–4 |
| [M · Independent release verification](M-release-tests.md) | Integration tests and sanitized report | Prepare now, functional baseline after 059J, final rerun after L and 061I | M1–10 |

059A and C are merged. Finish B and D on that base. Follow the dispatch order above for the rest. Start L inventory and M harness design early. Recheck L and rerun M after the full redesign.

## Engineering decisions adopted in ADR 015

| Proposed choice | Why and consequence |
|---|---|
| Same-origin server-sent events and replay from existing Postgres | Public updates flow one way. Keep authenticated writes on HTTP. Retain polling for broken streams. Verify proxy and storage behavior before promising timing. |
| A tab-scoped watch with validated typed criteria | Guests get useful matches without an account or a model call for each event. This visit only. No persistent buyer profile, native push or marketing email. |
| A separate private guest answer route | Reuse grounded evidence and keep public question writes, seller notifications and quota accounting distinct. |
| Staged, revision-bound gallery admission | A slow review cannot expose a pending image or replace the wrong gallery. Scoring remains separate. Photo consistency cannot prove unique identity. |
| Google through the existing account/session service | One buyer/seller identity. Requires real provider configuration and a verified callback path. |
| No demo-only auction changes | Keep existing limits and confirmation. Handle a max bid gracefully and have a backup live car. |

Tomer owns scope and spend. [ADR 015](../../adr/015-demo-contracts.md) fixes the engineering choices for the local build. The implementing PR reconciles the relevant requirements delta and course view. Provider configuration, live limits and paid tests still require review.

## Copyable handoff

> Work on Demo [ID] only. Read the repo agreement, docs/specs/056/README.md, requirements delta, your linked task and its dependencies at the accepted baseline. Identify conflicting edits before starting. Implement only approved scope on a dedicated branch, with tests for every acceptance ID. Preserve existing HE/EN, privacy, cost and deployment constraints. Mock external dependencies in CI. Update affected OpenAPI snapshots and the branch's changelog fragment. Return changed surfaces, FR/NFR mapping, acceptance evidence, exact test commands and results, outstanding verification, rollout and rollback. Flag contract or cost decisions to the Architect. Never merge your own work.

Every new endpoint uses the existing versioned service path and public proxy mapping, typed errors, validation and service-side authorization. Existing private rules apply to logs, evidence and traces. No new paid service, model, provider charge, bulk evaluation or production load is authorized by this handoff. Keep secrets and real photos, plates and documents outside Git. Use the repository's real-data policy for rehearsal.

**Evidence rule.** A spec is a plan. A scripted test proves only the scenario it ran. A live claim needs an observed result on the candidate. Keep fail and unverified visible, including provider access, spend approval, hardware and venue checks.
