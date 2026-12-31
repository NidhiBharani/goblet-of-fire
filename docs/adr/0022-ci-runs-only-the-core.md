# CI runs only static checks, core tests and the role journeys

Goblet is a free open-source project, so CI must stay small. Running every part of `pnpm check` on each push took 34 jobs and about 4.5 machine hours, and it failed for reasons unrelated to the change. The owner chose a short check on GitHub and keeps the full one local.

## Decisions

| Event | What runs |
| --- | --- |
| Pull request to `main` | `checks` (build, types, lint, format, contracts), `node`, `eval` and `api` |
| Merge to `main` | The same, plus `journeys`: one browser journey for each role |

- The `trials-*` and `browser-*` parts never run in CI. Neither do `api-size` and `harness-*`.
- A push to any other branch runs nothing.

## Considered options

- **One job for everything.** It reached its one-hour limit and was cancelled.
- **One job for each part.** About 30 machines built the runner images at once. GitHub answered some of the Hermes downloads with 429, and slower machines hit test time limits.
- **The full check on a schedule or a button.** It spends the same minutes and brings back the same failures.

## Consequences

A green check does not show that trials, harnesses or most screens work, so the developer does. Before pushing a commit, run every part on it with `pnpm check`. That includes the `trials-*`, `browser-*`, `harness-*` and `api-size` parts that CI skips. `pnpm test:summary` lists any part that failed or has not run on that commit.
