# Status

| | |
|---|---|
| Last session | 2026-12-02 |
| TurboBid `main` synced to | the PR #29 merge; release tag `v0.1.0` is on 87e9478 |
| Course repo synced to | a695045 (2 Dec: two LangGraph tutorials and a README row; `tasks/mid_project.md` unchanged since 25 Nov, no effect on our spec) |

## In progress
- PR #25 (`CLAUDE.md` working agreement v2) merged on 2 Dec with Tomer's explicit yes, before its checks were visible. GitHub Actions was slow that afternoon: the PR's run appeared about 18 minutes late and passed, on commit ec336e2; the commits after it changed only this file. Nothing left to investigate unless it happens again
- PR #26 (`CHANGELOG.md`, `AGENTS.md`) merged on 2 Dec, CI green, and tagged `v0.1.0` (87e9478)
- PR #27 (README links to this file) merged 2 Dec, CI green
- **Spec 003 rewritten to requirements v3 (PR #29, merged 2 Dec) and approved by Tomer**, including the photo rules: required at submit, never zero once submitted, first photo is the cover, no thumbnails. **Next: start an Opus Builder on it** (`feat/003-documents-and-relay`), then rewrite spec 004
- Follow-up for spec 009: the `auction.closed` event carries no `request_id`, unlike `listing.live` and `bid.placed`; add it when notifications are specified
- Repo cleanup done 2 Dec: 24 merged remote branches, 9 local branches and 3 old agent worktrees deleted

## Local setup (Tomer's Windows PC, 2 Dec)
- No Docker on this machine. Tests use Postgres 18 inside WSL Ubuntu (CI uses 16), reached at `127.0.0.1:5432`. WSL stops when idle, so hold it awake during a run (`wsl.exe -d Ubuntu -- sleep 600 &`). The 96 tests of spec 001 pass in about 2.5 minutes
- pgvector 0.8.1 is installed in WSL for Postgres 18 (2 Dec) and Postgres lists `vector` as available. The `turbobid` role is not a superuser, so whether it can run `CREATE EXTENSION vector` itself is not yet verified: spec 004 must settle who creates the extension, locally and on the instance
- The Architect reaches AWS through the AWS connector, as Tomer's course user. Account id, instance ids and addresses are not written in this public repo; the Architect reads them from the account each session

## AWS account, read on 2 Dec (nothing changed)
The course account, us-east-1, shared by the whole class. Tomer has two stopped instances there:

| | AgroPilot instance | RAGFlow instance |
|---|---|---|
| Size, disk | t3.medium, 20 GB | t3.xlarge, 50 GB |
| Elastic IP | yes | none |
| Instance role | its own | its own, Bedrock only |
| Open to the internet | port 3000 | nothing (22 and 80 from one address) |

- **Decision (Tomer, 2 Dec):** TurboBid deploys on the RAGFlow instance, and only after staff confirm it may be overwritten (the course still gives tasks on it). Until then, build locally. **AgroPilot is not touched:** its instance, Elastic IP, bucket and role stay as they are
- The RAGFlow instance role allows only `amazon.nova-pro-v1:0` and `amazon.titan-embed-text-v2:0`. Spec 011 must widen it to the product model and the judge model
- The RAGFlow instance has no Elastic IP: spec 011 allocates a new one (the account allows it)
- Bedrock in this account lists Claude Sonnet (4.5, 4.6, 5, 5.5) but no GPT-4: only `openai.gpt-5.4` and newer, and `openai.gpt-oss-*`. See "Needs Tomer"

## Done
- `CLAUDE.md` working agreement
- `docs/requirements.md`: every FR and NFR, all open questions decided
- ADR 001: transactional outbox
- Design system, copied to `docs/design/`
- All build specs, 001 to 013: `docs/specs/README.md` has the plan and the order

## Approved
- **Course staff approved the spec on 2 Dec 2026.** Building may start. `docs/spec.md` v3 is merged (PR #5)

## Decisions from staff, 2 Dec
- **No RDS.** Postgres 16 with pgvector runs on the EC2 instance, localhost only, with a nightly dump to S3 (spec 011, H-5 and H-6)
- **Models:** Claude Sonnet or lower, GPT-4 or lower. We use Sonnet for the product and GPT as the evaluation judge
- **MCP:** no separate mcp-server. listing-service mounts the endpoint itself and exposes two read-only operations by allow-list (ADR 002)
- **Accounts:** sellers (and bidders) must create an account, kept as lean as possible for a proof of concept: email, display name, password. No email verification, no password reset, no profile page. This is what U-1 to U-7 and spec 001 already say

## To do, in order
1. [x] Realign `docs/requirements.md` to spec v3: done 2 Dec, version 3. Hebrew and English are both first-class (section 14, decided 2 Dec). Tomer approved the Architect's choices. Open items O-1 to O-4 are in its section 17
2. [ ] Rewrite the stale build specs, using the ID map in requirements section 18. Done: 001, 002, 003, 011, 012, 014 (registry, new). Still stale: 004, 006 (a to c), 008, 010, 013. 009 needs the email-language rule (I-9). 007 is on hold. `docs/specs/README.md` has the state of each
3. [x] Spec 001 built and merged (PR #17, 2 Dec): 96 tests, CI green, all 27 acceptance criteria met
   - Spec 002 (bids and close) built and merged (PR #24, 2 Dec): all 18 acceptance criteria met
   - Spec 005 (worker) built and merged (PR #20, 2 Dec): all 18 acceptance criteria met
   - Spec 014 (registry) built and merged (PR #21, 2 Dec): 20 of 22 acceptance criteria met. data.gov.il refuses the bulk files to our client, so the load pages through the datastore API (ADR 003); the mileage dataset, 2.5 million rows, downloaded in 101 s. AC-18 and AC-19 (a real full load and a real plate lookup under 300 ms, both on the instance) are open until the instance is released
4. [ ] Spec 011: Postgres on the instance, deploy and CD. Waits for staff's answer on the RAGFlow instance; spec 011 needs the facts in "AWS account" above written into it first
5. [ ] Day one on the instance: test data.gov.il file downloads from us-east-1, and check free disk (40 GB needed)
6. [ ] Confirm with staff which GPT model id on Bedrock is within their limit
7. [ ] Then the parallel tracks: bids, documents, registry load, price model

## On hold
- **Price range** (pricing-service, spec 007): Tomer, 2 Dec. Yad2 has no official API; waits for a source of asking prices. Nothing else depends on it

## Blocked
- Nothing. Specs 003 to 013 wait for step 2 above

## Needs Tomer
1. Two questions for staff: (a) may the RAGFlow instance be overwritten with TurboBid, and from when; (b) which GPT model id on Bedrock may be the evaluation judge, since the account has no GPT-4 (NF-19). Spec 011 waits for (a)
2. A domain name for HTTPS: Tomer will try to get one. Without it the site runs on HTTP and spec 012 (MCP) is cut
3. A Langfuse project (cloud) and its two keys, set as secrets on the instance: agreed
5. Demo documents for the real cars: vehicle licence and an insurers' claims report for each, plus any inspection report or garage invoices
6. About an hour to review the 40 evaluation questions (spec 013)
