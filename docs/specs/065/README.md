# 065 · Sell, find, ask and bid in one conversation

Approved behavior, 15 Dec 2026. Base reviewed at f9bda3ac. [Decision](../../adr/017-demo-conversation.md) · [Requirements](../../requirements.md) · [Course view](../../spec.md). Each letter is a separate implementation task, branch and PR. Claude Design will supply visual treatment separately. Build behavior against current components now. Preserve stable semantic controls, focus, Hebrew RTL, English LTR and accessible labels. No speculative restyle.

## Queue

| [065A · Buy and Sell navigation and first turn](A.md) | — | web shell |
| [065B · Seller intake and conversation](B.md) | A | web seller |
| [065C · Identify files and read current kilometres](C.md) | — | listing + agent |
| [065D · Mixed uploads and mileage recovery](D.md) | B C | web seller |
| [065E · Editable listing card and publication](E.md) | D | web seller + listing text |
| [065F · Recommendations on the first search](F.md) | — | agent + listing Find |
| [065G · Capture visible cars before the layout changes](G.md) | A | web marketplace |
| [065H · Resolve references and route buyer messages](H.md) | G F | web conversation |
| [065I · Answer and compare without leaving results](I.md) | H | web Q&A |
| [065J · Bid from conversation with confirmation](J.md) | I | web auction |
| [065K · Enable and rehearse the complete journey](K.md) | E J | integration |

Start A on TomerLaptop and C on TomerPC when available. With one Builder take A → C → B → F → D → E → G → H → I → J → K. With two, keep one on seller web and the other on backend then buyer work. Serialize C, F, E and H when changing shared service contracts. A owns shared submit wiring. G and B consume it without competing shell edits. Wait for prerequisites on main. If an active owner needs the same file, select another ready task. K follows both paths.

```mermaid
flowchart LR
 A --> B --> D --> E --> K
 C --> D
 A --> G --> H --> I --> J --> K
 F --> H
```

## Claim and report

Opus 5.5 medium takes one ready task at a time. Read CLAUDE.md, this page, ADR 017 and the assigned letter. Before starting request a reservation from the coordinating chat. The coordinator checks both hosts, available resources, other T3 work and existing CI coverage. Record task, owner, machine, base SHA, checkout, selected tests, isolated DB, ports, browser, start time and log location here in the coordinating conversation. No status-only commits. Release after report. Verify stopped work before transferring ownership.

Use feat/065<letter>-<slug> from fresh main. One isolated checkout per writer. Keep a separate mock, build output, profile and logs. Local Postgres with pgvector, mocked external services and matching web mock rewrite. One browser job per machine, one Playwright worker. Run changed cases and direct dependents only. For shared contracts check producer and consumer. Reuse valid results at identical revision/configuration. Split distinct jobs, never rerun a passing shard to keep a host busy. If a host is unavailable use the other for uncovered work.

Group tested edits in one push where possible. Include required changelog fragment and contract regeneration. No CI bypass, manual deploy, AWS work or paid evaluation. Required PR CI remains in force. Coordinate the mandatory shipping suite once on the release revision, including combined offline evaluation for scoring changes. No duplicate full local suites per task. Preserve valid CI evidence. Report a blocker immediately and continue unrelated ready work through the coordinator.

Return in this chat after each task with task ID, PR URL, head SHA, changed paths, each FR and acceptance ID with evidence, machine, exact test selection, pass/fail/skip counts, logs, outstanding risks, CI state, resources released and proposed next ready task. Architect reviews and merges. Claim again after reporting. A PR alone does not unblock dependents.

## Budgets

- Local pending feedback within 150 ms of accepted input, before network response. Targets at p95 are 300 ms registry lookup, 8 s listing answer, 500 ms bid and 90 s submitted checks for up to five documents. Track the 180–240 s demo separately. Local mocks prove sequence only.
- No additional model call for navigation, viewport, bid or reference matching. At most one existing parser call per Find or structured sell turn, one generation per relevant copy update, one inspection per image attempt. Reuse Q&A and worker budgets. No new infrastructure.
- Zero cross-account draft access, zero public evidence images, zero model-initiated publication or bid. Authenticate and validate server-side. Treat words, uploads and client IDs as untrusted. No personal info, real plates, raw files or private URLs in committed fixtures or logs.
- Existing structured errors, timeouts and retry controls apply. No indefinite spinner. Preserve user work and reject stale responses by identity and generation. Failures never imply success. No new tables or events planned. Paths in tasks are relative to /api/v1 unless specified. Escalate unlisted contract or scope changes.

## Deferred visual handoff

Claude Design owns layout details, typography and styling. Map supplied designs to A, D, E, G, I and J states when available, including pending, empty, error and confirmation states. Keep the same workflow and retest only affected interactions. No visual dependency blocks the functional queue.
