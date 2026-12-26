# Decisions made after the PRD was locked

The workbook is the source for everything else in this folder. These decisions were made by the owner during the build and override it where they differ. The workbook has not been updated for them yet.

| Date | Decision | Overrides |
|---|---|---|
| 2026-12-26 | The platform has its own model gateway in front of the proxy link (ADR-0006). | The stack page's per-trial LiteLLM keys. |
| 2026-12-26 | An Engineer sees the expected value of every check, to debug a failed trial. The reference solution (the Answer) and the rubric's examples stay hidden from an Engineer who is not also an Author. | Permissions: task.view "without the answers" as applied to checks. |
| 2026-12-26 | Milestone 1 has no way to add an Engineer. Only the first admin signs in until invitations arrive in milestone 6. The Engineer role and its refusals are still built and tested. | Nothing. |
| 2026-12-26 | No fake harness. Every harness is real, starting with Pi, which is a supported harness beside Hermes and OpenCode. Tests replace the model with a canned model, never the harness (ADR-0008). | Spec #1's fake harness. Adds a third harness to HAR-02. |
| 2026-12-26 | Each trial has its own network and one of three network policies: No internet (default), Limited (allowed domains) or Internet. Never container to container (ADR-0007). | The stack page's single sandbox network. Extends RUN-11. |
| 2026-12-26 | The first admin's one-time link lasts 24 hours, as a named setting. If it expires unused, a restart writes a new one to the setup log. | Nothing; the PRD gave no value. |
| 2026-12-26 | The platform never assigns a cause to a failure by itself (ADR-0011). A trial where a check could not run (a pattern that takes too long, the grading service failing) ends "Failed: awaiting diagnosis" with the grader's own error as the reason. It counts as a failure by default; every view that shows a pass rate or a verdict has a filter to leave such trials out. | rules.md: adds a trial result. The earlier reading that such a trial is "Failed: wrong result". |
| 2026-12-26 | A person can start a cross-check from any failed trial: the same task version on other configs, spend shown first, trials marked and never in a verdict, result as a grid. A person then assigns a diagnosis: model, harness, config, task or platform, with a note, recorded in the trail. Model, harness or config keeps the trial Failed with that cause; task or platform makes it Not scored, and a fixed task is regraded from stored output. Built in milestone 5. | features.md: adds to failure analysis (FAL). Needs new storyboard screens. |
| 2026-12-26 | A check pattern that does not compile is refused when the task is saved. | Nothing. |
| 2026-12-26 | Deferred, good to have: suggested causes and fixes drawn from past diagnoses, each accepted or rejected by a person. Milestone 7. | Adds a Should feature. |
