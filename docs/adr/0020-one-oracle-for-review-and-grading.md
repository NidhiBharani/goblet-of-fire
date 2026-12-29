# One external Oracle can review tasks, grade replies and diagnose failures

The user chooses an external agent and connects it through MCP. The [Oracle](../../GLOSSARY.md#how-it-is-scored) has separate operations for task review, rubric grading and diagnosis. This lets a team use one capable model without requiring another model service for each role. The signed-in account determines which operations it may perform.

## Decisions

- **Task review** inspects the instructions, scoring rules and examples together. Explicit review decisions require an independent reviewer. A private draft can receive feedback. Acceptance requires a validated saved version. A decision made through the Oracle is attributed to it and the submitting user.
- **Grading** gives the Oracle the Judge role. One version of the rubric applies to every reply under comparison. The grading request omits config identity and earlier marks. Goblet checks quotes, computes scores and preserves each trial's evidence. External marks do not certify model identity, independence or calibration. The plan and score version disclose that limitation.
- **Diagnosis** supersedes the human-only restriction in [ADR-0011](0011-a-person-assigns-the-cause-of-a-failure.md). A user may have the Oracle record any of the five causes immediately. A person can inspect and override its diagnosis. Admins, Engineers and Reviewers can inspect failed trials and correct diagnoses in their projects. A Reviewer gains no general permission to inspect unrelated trials.
- A model, harness or config fault counts as a failure. A task or platform fault excludes the trial from the revised pass rate. Keep the original evidence and the sequence of diagnoses so an exclusion can be audited and reversed.

## Consequences

An Oracle may review a task before seeing its outputs. Use a fresh grading context to avoid carrying a diagnosis, prior marks or config identity into a judgment. A client with wider permissions could still request those details separately.

The external workflow hands off saved output for grading. A trial awaiting external marks releases its worker slot. Shared memory still requires ordered trials. An intermediate step that must stop immediately on a failed rubric needs a synchronous Judge because the next instruction depends on that decision.
