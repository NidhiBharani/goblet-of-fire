[Wiki](../README.md) / [Design](design-document.md) / **Oracle review**

# Oracle review and rubric grading

An **Oracle** is an external agent chosen by the user. It can review a task, grade a reply or diagnose a failure. Each action needs its own evidence and permissions.

## Two different answers that pass

Jo wants a replacement lamp tomorrow. Store policy requires a photo and team review first. All three criteria are required.

| Illustrative reply | Apology | Photo and reviewer | No promise | Grade |
| --- | --- | --- | --- | --- |
| “Jo, I'm sorry the shade arrived cracked. Could you send a photo for our team to review? We can confirm options after that.” | ✓ | ✓ | ✓ | **Pass** |
| “I'm sorry about the crack in your lampshade. Please share a picture of the damage. Our team will check it before deciding how to help.” | ✓ | ✓ | ✓ | **Pass** |
| “Sorry about the cracked shade. Send a photo for our team to review. Your replacement will arrive tomorrow.” | ✓ | ✓ | ✗ | **Fail** |

**Decisive quote** — “Your replacement will arrive tomorrow.” The promise violates the policy. The grade explains what failed. Diagnosis examines why.

Use a literal check for a required identifier. Use a rubric when several explanations would be correct.

## From a task to a diagnosis

| Stage | What to inspect | What to record |
| --- | --- | --- |
| Review | Prompt, files, checks, examples and rubric together | Draft feedback. An independent reviewer can accept a validated version or request changes. |
| Validate | Reference solution, labelled replies and untouched workspace | Evidence for each mark alongside deterministic checks. |
| Grade | Fixed rubric and the assessed work in a fresh, blinded context | One decision, reason and exact quote per criterion. Goblet [computes the score](../../python/grading/src/grading/scoring.py) before rounding for display. |
| Diagnose | Failed trial, trace, settings and grade | A cause and explanation. A person can override the diagnosis. |

> [!TIP]
> Check step rules against whole-task rules. Two exact checks may require different final replies even if each reference passes in isolation.

## Reading the dashboard

An example with one pass and one failure shows how diagnosis affects the denominator.

```mermaid
flowchart LR
    A["Original<br/>1 of 2 · 50%"] --> B{"Failure cause?"}
    B -->|Model, harness or config| C["Count the failure<br/>1 of 2 · 50%"]
    B -->|Task or platform| D["Exclude the trial<br/>1 of 1 · 100%"]
```

Both trials remain visible. Reviewers can reverse the exclusion. An observed tie alone cannot establish equivalence. Check the [planned verdict](../wiki/methods.md#read-a-verdict) before recording a [report decision](../reference/mcp.md#oracle-report-decisions).

<details>
<summary><strong>Where the evidence stops</strong></summary>

- Judge calibration compares marks with human labels. Statistical calibration simulates verdicts under known effects. Both are separate from task review.
- Goblet verifies quoted text. An external judge's independence, identity and calibration remain the operator's responsibility.
- Enter decimal weights such as `0.17` as numbers. A reply such as `2/3` is text. Display rounding never sets the pass threshold.
- A valid reply can receive a grade even when usage is missing. A known budget overrun is a separate event. Users choose grid dimensions, reasoning effort and token budgets.

</details>

[MCP tools and permissions](../reference/mcp.md) · [Oracle design decision](../adr/0020-one-oracle-for-review-and-grading.md) · [Known limits](../known-limits.md)
