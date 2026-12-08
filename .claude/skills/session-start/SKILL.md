---
name: session-start
description: The Architect's start-of-session sync for TurboBid. Reads what changed on main and in the course repo since the commits recorded in docs/status.md, lists open PRs, checks the instance state, and reports to Tomer in a few lines. Use at the start of every session, or when Tomer asks where things stand.
---

# Session start

This carries out "Start of every session (Architect)" in `CLAUDE.md`. Everything here only reads; nothing is changed or started.

## 1. The recorded sync points

Read the table at the top of `docs/status.md`. It holds two commits: the TurboBid `main` commit and the course-repo commit of the last session.

## 2. TurboBid since then

```bash
git fetch --prune
git log --oneline <recorded main commit>..origin/main
gh pr list --state open
git branch -r --no-merged origin/main
```

Note any commit that did not come through a PR, any open PR, and any remote branch with no PR.

## 3. The course repo since then

```bash
gh api 'repos/alonitac/OzVeruach26/commits?per_page=1' --jq '.[0].sha[0:7]'
gh api 'repos/alonitac/OzVeruach26/compare/<recorded course commit>...HEAD' --jq '{ahead: .ahead_by, files: [.files[].filename]}'
```

If `ahead` is 0, nothing changed. Otherwise read the changed files, `tasks/mid_project.md` first, then new tutorials:

```bash
gh api 'repos/alonitac/OzVeruach26/compare/<recorded course commit>...HEAD' --jq '.files[] | select(.filename == "tasks/mid_project.md") | .patch'
```

A change that touches `docs/spec.md` or `docs/requirements.md` is handled before any new work.

## 4. The instance

Read the instance state as the `instance` skill describes (state only). The course's keeper stops every running instance at about 01:00, 08:00 and 16:00 Israel time, so say the state and when the next stop falls.

## 5. The rest of the status file

Read "Next session, in order" and "In progress" in `docs/status.md`.

## 6. Report to Tomer

A few lines, the blocker or decision first:

- course repo: changed or not, and what it means for our spec;
- `main`: what merged since last session, open PRs, the latest Deploy run (`gh run list --workflow Deploy --limit 1`);
- the instance: running or stopped, and the next keeper stop;
- today: the first items of "Next session, in order", and which of them wait on Tomer.

Days left to the fixed dates in `CLAUDE.md` ("Course deadlines") belong in the report when one is within a week.
