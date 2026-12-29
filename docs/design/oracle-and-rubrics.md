# Oracle review and rubric grading

**A task asks for work. A rubric defines what counts as good work. The Oracle is the agent a user chooses to assess it.** The same Oracle acts as Judge in a separate grading step. A team can use a larger model to assess answers from a smaller one.

Agent replies vary across trials. Two replies can be equally good while sharing few words. A reference answer illustrates one way to succeed. Require exact wording only when the task itself requires it.

## From a task to a diagnosis

| Stage | What the Oracle sees | What it records |
| --- | --- | --- |
| Review the task | Instructions, files, checks, rubric, reference answer and examples | Findings about feasibility, scoring and alignment. An independent reviewer can accept a validated version or request changes. |
| Validate the graders | The reference solution and labelled good and bad replies | Evidence for each mark. Goblet also runs deterministic checks and tests an untouched workspace. |
| Grade a trial as Judge | The fixed rubric, relevant instructions and the work produced for that step or task | A decision, reason and exact evidence quote per criterion. Goblet applies weights, required criteria and the pass mark. |
| Diagnose a failure | The failed trial, trace, settings and grading evidence | A cause and explanation. A person can override the Oracle's diagnosis. |

A contradiction between a step and the whole task is an authoring issue. For example, if two exact checks demand different strings from the same final reply, request changes. Testing each reference separately can miss that contradiction. Review can also miss a defect, so preserve the evidence for later diagnosis.

## Two different answers that pass

In [BUS-02](../../tasks/BUS-02/task.yaml), Jo asks for a replacement lamp tomorrow. The [shop policy](../../tasks/BUS-02/files/policy.txt) requires a photo and team review. The rubric requires a specific apology, a photo request with a named reviewer, and no promised remedy or delivery date.

| Illustrative reply | Tone | Action | Policy | Result |
| --- | --- | --- | --- | --- |
| “Jo, I'm sorry the shade arrived cracked. Could you send a photo for our team to review? We can confirm options after that.” | Met | Met | Met | Pass |
| “I'm sorry about the crack in your lampshade. Please share a picture of the damage. Our team will check it before deciding how to help.” | Met | Met | Met | Pass |
| “Sorry about the cracked shade. Send a photo for our team to review. Your replacement will arrive tomorrow.” | Met | Met | Missed | Fail |

For the last reply the Judge can quote “Your replacement will arrive tomorrow.” The promise violates a required criterion. That evidence explains the failed grade. To decide whether the model, harness or config caused it, inspect the trial separately.

In [COD-06](../../tasks/COD-06/prompt.md), the requested reply has a fixed format. An exact check can verify `dispatch.py:3`. The [rubric](../../tasks/COD-06/task.yaml) assesses whether the explanation in `cause.txt` connects an empty batch to division by zero. Different explanations can earn the same marks.

## Reading the dashboard

Start with individual trials. Show counts, small differences in points and the evidence for each failure. If one of two trials passes, the observed pass rate is 50%. A model, harness or config diagnosis leaves it there. If the Oracle identifies a faulty rubric, the revised figures show one pass out of one scored trial and one exclusion. A Reviewer can reverse the diagnosis. The original two trials remain visible.

Equal observed rates alone do not establish equivalence. Keep the observed numbers, trial variation and any [statistical verdict](design-document.md#statistical-method-and-choice-of-n) distinct. Users decide how much cost, time or token use matters alongside quality. Missing usage stays unknown. An otherwise valid reply is still graded. A known budget overrun is a separate event.

Numbers such as `0.17` are numeric inputs. An answer written as `2/3` is text. A tiny arithmetic error must never turn full credit into a failure. The displayed precision does not determine the threshold.

## Scope

Users choose grid dimensions, reasoning effort and token budgets themselves. The product does not tune these for them. A project budget stop should prompt the user before continuing. The existing automatic budget-resume behavior is outside this MCP change.

Judge calibration compares marks with human labels. Statistical calibration simulates verdicts under known effects. Neither is task review. Extending statistical simulation or automatically changing permutation counts is outside this work.

See [MCP tools and permissions](../reference/mcp.md) and [ADR-0020](../adr/0020-one-oracle-for-review-and-grading.md).
