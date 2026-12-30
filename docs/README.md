[Home](../README.md) / **Wiki**

# Experiment guide

| Question | Read | Decision |
| --- | --- | --- |
| What changed? | [Design](design/design-document.md) · [Schema](wiki/schema.md) | Pin one baseline and vary one setting. |
| What counts as success? | [Task examples](wiki/extend.md#add-a-task) · [Grader validation](wiki/methods.md#validate-a-grader) | Check the reference and a plausible wrong answer. |
| How much evidence is enough? | [Choose N](wiki/methods.md#choose-n) · [Cost](cost-estimate.md) | Budget for distinct tasks before adding repeats. |
| Can I trust this result? | [Verdict rules](wiki/methods.md#read-a-verdict) · [Known limits](known-limits.md) | Inspect excluded tasks, judge agreement and retries. |
| Which config should ship? | [Report decisions](reference/mcp.md#oracle-report-decisions) · [Deployments](wiki/operations.md#deploy-a-pair) | Record the trade-off separately from the statistical verdict. |

## Interfaces

[Harness contract](wiki/process.md) · [Model gateway](wiki/extend.md#model-adapter-interface) · [Config API](reference/configs.md) · [MCP](reference/mcp.md) · [Oracle grading](design/oracle-and-rubrics.md)

[Open the interactive visual guide locally](design/stack-architecture.html) · Execution, trace, verdict, sample size and schema.

## Engineering

[Installation](../README.md#set-up) · [Operations](wiki/operations.md) · [Evaluation](../eval/README.md) · [Tests](agents/workflow.md#choosing-tests) · [Decision records](adr) · [Assumptions](assumptions.md) · [Glossary](../GLOSSARY.md)
