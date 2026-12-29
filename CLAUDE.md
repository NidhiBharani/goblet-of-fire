# Goblet of Fire

An agent evals platform: it compares configs (harness x model x settings) over a task set and says, with evidence, whether one is better, worse or inconclusive.

## Read first

- `GLOSSARY.md`: the project's language. Use these terms everywhere.
- `docs/adr/`: decisions that stand.
- `CODING_STANDARDS.md`: how code is written here.
- `docs/agents/workflow.md`: how work moves, the milestones and the test seams.
- `docs/prd/`: the product requirements, one file per workbook sheet. `features.md` has acceptance criteria, `rules.md` has states and the verdict method, `permissions.md` has roles.
- `docs/design/storyboard/`: the 39 approved screens. `docs/design/stack-architecture.html`: the stack and architecture.

## Rules

- Work on the integration branch `build/v1` or a branch cut from it. Never commit to or merge into `main`.
- Never put a secret in a commit, issue or log. Never call a real model from an automated test. Get explicit user permission for each chargeable live run, even when credentials are configured.
- If a requirement is unclear or two documents disagree, stop and ask; do not guess.

## Agent skills

### Issue tracker

Specs and tickets are GitHub issues on NidhiBharani/goblet-of-fire. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
