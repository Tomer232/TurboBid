---
name: spawn-builder
description: Start a TurboBid Builder subagent on one spec from docs/specs/ or on one fix brief, on its own branch and worktree. Use when a spec is merged and ready to build, or when a bug's cause is known and the fix needs writing.
---

# Start a Builder

The Architect never writes product code. This hands one unit of work to the `builder` agent (`.claude/agents/builder.md`).

## 1. Checks before starting

- **The spec is on `main`.** The Builder reads it from the repository, so the spec's own PR is merged first. Its row in `docs/specs/README.md` says "Ready".
- **The Q&A with Tomer is done.** Nothing in the spec is still an open product, scope or money question.
- **No clash.** Specs that touch the same service or contract run one after the other. List running Builders and open `feat/` and `fix/` PRs, and wait if one overlaps.
- **Nothing billed.** If the work needs a real AWS or Bedrock call, that step stays with the Architect and needs Tomer's yes; the Builder mocks it.

## 2. Pick the model

| Work | Model |
|---|---|
| Default: a spec with design freedom, several files, or any judgement | Opus 5.5 (the agent's default) |
| Small, mechanical and fully specified: a rename, a copy change, a release cut | Sonnet 5.5 (`model: "sonnet"` on the Agent call) |

Never start a Builder on Fable.

## 3. Start it

Call the Agent tool with `subagent_type: "builder"` and `isolation: "worktree"`, one call per spec. Independent specs go out in one message so they run in parallel.

If `builder` is not among the agent types of this session (it was added after the session started), use `general-purpose` with `model: "opus"` and make the first line of the brief: "Read `.claude/agents/builder.md` and follow it."

The brief for a spec:

```text
Implement docs/specs/<NNN-name>.md.
Branch: feat/<NNN-name>, cut from origin/main at <short commit>.
Scope: <the sections of the spec, if only part of it is this PR>.
Already decided: <answers from the Q&A or earlier reviews that are not yet in the spec, or "nothing beyond the spec">.
Depends on: <PRs or specs that must be on main first, with their state>.
Verify: <how to run the relevant tests locally, and anything to check by hand>.
```

The brief for a fix, on `fix/<short-name>`:

```text
Problem: <what is wrong, as observed, with the command or page that shows it>.
Cause: <the file and line, and why it misbehaves>.
Expected behaviour: <what it must do instead, and the FR or AC it belongs to>.
Verify: <the failing test to write first, and how to confirm the fix>.
Branch: fix/<short-name>, cut from origin/main at <short commit>.
```

A fix that changes specified behaviour gets a spec change or an ADR first.

Long runs stop if the PC sleeps: ask the app to keep the PC awake while Builders run, and tell Tomer the lid has to stay open.

## 4. While it runs

- **A question from the Builder:** answer it. If the answer changes the spec, write the change or an ADR in `docs/` through its own PR and tell the Builder which commit holds it. Ask Tomer when the question is product, scope or money.
- **Do not do its work.** If it is stuck, give it the cause and the direction, not the code.

## 5. When it reports

Its report is a claim, not proof. Run the `review-pr` skill on the PR it opened.
