# 11. A person assigns the cause of a failure

Date: 2026-12-26

[ADR-0020](0020-one-oracle-for-review-and-grading.md) supersedes the human-only diagnosis rule. The scoring effects below still apply.

## Context

A trial can fail for reasons the platform cannot tell apart: the model, the harness, the config, the task (a bad check or rubric) or the platform itself. A check that could not run is the clearest case.

## Decision

The platform never assigns a cause by itself. Such a trial ends "Failed: awaiting diagnosis" and counts as a failure by default; filters leave it out on request. A person runs a **Cross-check** on other configs and assigns a **Diagnosis**. The platform may show a hint from the cross-check grid, never a label. Only a diagnosis of task or platform moves the trial to **Not scored**.

## Consequences

Pass rates are pessimistic until someone diagnoses. Every pass rate and verdict view needs the filter. Diagnoses go in the trail.
