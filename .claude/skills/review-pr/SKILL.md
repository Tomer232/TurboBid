---
name: review-pr
description: Review a TurboBid pull request against its spec, one FR, NFR and acceptance criterion at a time, then merge it if the review passes and CI is green. Use when a Builder reports a PR, or when Tomer asks to review or merge a PR by number.
---

# Review a PR against its spec

Input: a PR number. This carries out "When reviewing a PR" and "Merging" in `CLAUDE.md`.

## 1. Read the PR and its spec

```bash
gh pr view <number> --json title,body,headRefName,baseRefName,files,commits,author
gh pr diff <number>
gh pr checks <number>
```

Find the spec from the branch name (`feat/NNN-name`) or the PR description and read it in full, with the review decisions recorded at its end. A `fix/` PR is checked against the fix brief and the FR it restores. A `docs/` PR is checked against the rules in step 4 only.

Read the changed files themselves, not only the diff, where a criterion depends on surrounding code.

## 2. The requirement table

One row for every FR, NFR and acceptance criterion the spec lists, in the spec's order. No row is skipped or merged with another.

| Id | Verdict | Evidence |
|---|---|---|
| AC-1 | met | `services/listing/tests/test_bids.py:42` asserts it; code at `services/listing/src/.../bids.py:88` |
| AC-2 | not met | what is missing or wrong, with the file and line |
| NF-3 | not verifiable | why, and what would verify it (a real Bedrock run, the deployed site) |

- **met** needs a test that would fail without the change, or the code path itself when the criterion is not testable. A test that only exercises a mock of the thing under test does not count.
- **not verifiable** is for what needs a real run. It is carried into `docs/status.md`, not waved through.
- Compare the Builder's own table with yours; say where they differ.

## 3. Readability

Check the diff against "Code a human can read" in `CLAUDE.md`, rule by rule: names, one job per function, no speculative abstraction or dead code, comments that say why, type hints, no silenced lint rule, existing patterns followed, nothing touched beyond the spec. A PR that fails this section is rejected even when every test passes. Give the file and line for each finding.

For a bug-hunting pass beyond the spec, run `/code-review` on the PR and fold in what survives.

## 4. Repository rules

- Commits: `type(scope): what changed`, each one logical change. No "fix" or "wip".
- The PR description says what, why and how it was tested, and maps changes to FR ids.
- Behaviour changed: one fragment in `changelog.d/` named after the branch, and no edit to `CHANGELOG.md` (CLAUDE.md, Git and GitHub). The PR does not edit `docs/status.md` unless it comes from the main Architect session.
- An endpoint changed: `contracts/openapi/<service>.json` regenerated in this PR.
- The design changed: `docs/spec.md` updated in this PR, with text the Architect approved, and still 4 pages or fewer.
- No secret, licence plate, real document or account-specific value in the diff. The repository is public.
- No new dependency, AWS service or model that was not approved.
- A web change: start `mock-api` and `web` from `.claude/launch.json` and look at the changed pages in Hebrew and English.

## 5. Verdict

**Pass** means every row is met or not verifiable for a stated reason, steps 3 and 4 are clean, and no check in `gh pr checks <number>` has failed.

On a pass:

```bash
gh pr checks <number>
gh pr merge <number> --auto --merge
```

Auto-merge is on for this repository (Tomer, 10 Dec 2026): GitHub merges the PR as soon as every required check is green, or at once if they already are, and deletes the branch on GitHub. A check that fails later leaves the PR open; look at it again. Do not wait on CI in a loop. Delete the local branch and its worktree once it has merged, and tell Tomer what merged and why in two or three lines.

On a fail, send the findings to the same Builder (it has the context), each with the id, the file and line, and what the spec requires. Do not fix anything yourself. Review again from step 1 when it reports back.

## 6. Record what the review decided

A choice made during review that is not in the spec (an accepted limit, a settled open decision, a rule clarified) is written into the spec under a "Decided in review" section, through a `docs/` PR. Criteria left not verifiable go into `docs/status.md` at session end.
