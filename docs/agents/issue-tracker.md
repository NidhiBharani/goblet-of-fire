[Wiki](../README.md) / [Build workflow](workflow.md) / **GitHub issues**

# GitHub issues

Use `gh` for all tracker operations. Specs and tickets are issues. Publishing creates an issue and fetching a ticket reads it.

**Before the first issue creation in a session**, check `git remote -v` and `gh repo view --json nameWithOwner`. Forks can default to upstream. File only in the user's own repository. Confirm a mismatch with the user. This includes `mattpocock/skills`, the source of the shared skills.

## Conventions

| Operation | Command |
| --- | --- |
| Create | `gh issue create --title "..." --body "..."` · Use a heredoc for multiple lines. |
| Read | `gh issue view N --json number,title,body,labels,comments` |
| List | `gh issue list --state open --json number,title,body,labels,comments` · Filter with `--label` or `--state`. |
| Parent | `gh issue create --parent PARENT …` or `gh issue edit PARENT --add-sub-issue CHILD` |
| Dependencies | `gh issue create --blocked-by N,M …` or `gh issue edit CHILD --add-blocked-by BLOCKER` |
| Open blockers | `gh api repos/{owner}/{repo}/issues/N --jq .issue_dependencies_summary.blocked_by` · Start only at zero. `blockedBy` also lists closed issues. |
| [Labels](triage-labels.md) | `gh issue edit N --add-label "..."` or `--remove-label "..."` |
| Close | `gh issue comment N --body "..."` then `gh issue close N`. An already closed issue drops `close --comment` silently. |

<details>
<summary>Older clients and unavailable GitHub features</summary>

Use native sub-issues and blockers. With `gh` before 2.94, obtain the numeric database ID with `gh api repos/{owner}/{repo}/issues/N --jq .id`.

```sh
gh api --method POST repos/{owner}/{repo}/issues/PARENT/sub_issues -F sub_issue_id=CHILD_DB_ID
gh api --method POST repos/{owner}/{repo}/issues/CHILD/dependencies/blocked_by -F issue_id=BLOCKER_DB_ID
```

When unavailable, start the child body with `Part of #PARENT` and/or `Blocked by: #N, #M`. All blockers must be closed.

</details>

## Pull requests as a triage surface

**PRs as a request surface: no.** Issues and pull requests share numbers. Resolve an ambiguous number with `gh pr view N`, then `gh issue view N` if needed. Use `gh pr view N --comments` separately for comments and `gh pr diff N` for changes.

## Wayfinding operations

| Step | Action |
| --- | --- |
| Map | Create one issue with `--label wayfinder:map` and sections for Notes, Decisions so far and Fog. |
| Tickets | Link each child as a sub-issue. Prefix `research`, `prototype`, `grilling` or `task` with `wayfinder:`. If unavailable, use a task list and parent references. |
| Select | Take the first open, unassigned child with zero open blockers in map order. Use the task list and blocker lines if necessary. |
| Claim | First write of the session is `gh issue edit N --add-assignee @me`. |
| Resolve | Comment with the answer, close the issue and add a short summary and link under **Decisions so far**. |

```sh
gh api --paginate repos/{owner}/{repo}/issues/MAP/sub_issues --jq '.[] | select(.state == "open" and (.assignees | length) == 0 and .issue_dependencies_summary.blocked_by == 0) | "#\(.number) \(.title)"'
```
