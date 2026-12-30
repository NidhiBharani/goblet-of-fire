[Wiki](README.md) / **Assumptions** · [Original workbook](prd/assumptions.md) · [Changes after lock](prd/decisions-after-lock.md)

# Which assumptions affect a verdict?

| Assumption | What breaks it | Decision |
| --- | --- | --- |
| Tasks represent the workload | Public examples, near-duplicates or a single task family | Sample fresh work before tuning. Keep main tasks explicit. [Task weighting](adr/0005-tasks-are-the-unit-of-analysis.md) |
| A comparison isolates one cause | Different tools, model, memory or budgets changed together | Attribute the effect to the pair. Use a matched comparison to isolate the cause. [Configs](adr/0016-compose-configs.md) |
| Repetitions are independent | Shared memory carries an answer into a later trial | Withhold the verdict. Reset the workspace at session boundaries when testing recall. [Task steps](adr/0018-task-steps.md) |
| The same model answered | A proxy retargeted an alias | Check the reported model and judge eligibility. [Call evidence](adr/0012-a-model-call-has-its-own-row.md) |
| Missing trials are harmless | More timeouts or grading faults on one side | Inspect retries and both diagnosis views. Withhold a verdict that changes under the missing-as-failure check. [Rules](wiki/methods.md#read-a-verdict) |
| A judge is independent | Family overlap or biased labels | Compare against blinded human marks and disclose overlap. [Oracle](adr/0020-one-oracle-for-review-and-grading.md) |
| A price is a charge | Missing provider usage or an inferred cache discount | Show coverage and distinguish estimated cost from billed spend. [Costs](cost-estimate.md) |

## Operational decisions

| Domain | Policy |
| --- | --- |
| Execution | One host, one orchestrator, real harnesses. Only model replies are scripted in tests. [Isolation](adr/0002-one-container-per-trial.md) |
| Access | Playground changes stay private. Each deployment pins its own pair. [Release management](wiki/operations.md#deploy-a-pair) |
| Failure attribution | A task or platform exclusion changes the scored sample. A config failure stays in it. A cross-check informs diagnosis and never joins the planned comparison. [Diagnosis](adr/0011-a-person-assigns-the-cause-of-a-failure.md) |
| Rescoring | Keep the original output and report version. Evaluate changed criteria on that output before paying for new trials. [Design](design/design-document.md) |
