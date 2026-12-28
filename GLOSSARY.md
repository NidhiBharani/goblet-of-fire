# Goblet of Fire

An agent evals platform. It runs the same tasks against two or more configs, repeats them, and says whether one is better, worse or inconclusive, with evidence that can be opened and checked.

## Language

### What is compared

**Harness**:
The program around a model: its loop, tools, skills, memory and prompts.
_Avoid_: agent framework, runtime

**Adapter**:
The code that connects one **Harness** to the platform, behind one shared interface.
_Avoid_: plugin, connector, driver

**Harness build**:
An installed, numbered version of a **Harness** with the settings it supports.

**Model entry**:
A model name on the **Proxy link** with its limits, price and the real model behind the name.
_Avoid_: model config

**Model family**:
A group of models that share the same supported settings.

**Capability map**:
The record of which settings each **Adapter** and **Model family** supports.
_Avoid_: validation JSON, compatibility matrix

**Config**:
The setup compared in an **Experiment**. It combines a **Harness build** and its settings, including the choice of **Agent profile**, with a **Model entry** and its settings.
_Avoid_: agent, variant, arm, candidate

**Config version**:
A saved, numbered state of a **Config** that never changes.

**Baseline**:
The **Config version** every other one in an **Experiment** is compared with.

**Agent profile**:
An optional set of instructions, skills and seed memory for one **Harness**, reusable across its compatible **Harness builds**. The harness settings in a **Config version** specify one profile version or **No profile**.
_Avoid_: behaviour profile, persona, system prompt

**No profile**:
A **Harness** setting that adds no instructions, skills or seed memory from an **Agent profile**. The other harness settings still apply.

**Memory mode**:
How memory carries over for a **Config**: on, on from seed, shared, or off. Off is a valid choice, never a failure.

### What is run

**Task**:
One piece of work with a question, reasoning, answer and scoring. Each **Task** belongs to exactly one **Task set** from its first draft, and a copy in another set is a separate task with its own history.
_Avoid_: test case, sample, prompt

**Tag**:
The focus of a **Task** (such as file analysis) or what it measures (memory, skill or control).
_Avoid_: label, category

**Question**:
The prompt, **Sessions** and starting files presented to the **Harness** for a **Task**.

**Reasoning**:
Why an answer is right, written by the author for the **Judge**.

**Answer**:
The reference solution, or an example reply that passes.

**Session**:
One conversation within a **Trial**. A **Task** can have several, to test memory.

**Task set**:
A named collection in a **Project** that owns its **Tasks**, including drafts.
_Avoid_: suite, dataset, benchmark

**Task set version**:
A published snapshot of a **Task set** that fixes the ordered list of **Task versions** for evaluation.

**Main tasks**:
The **Tasks** that decide the **Verdict**. The others only check that nothing else got worse.
_Avoid_: primary tasks, target tasks

**Experiment**:
A locked **Plan** and everything run under it.
_Avoid_: eval, job, study

**Plan**:
The **Baseline**, the comparisons, the **Main tasks**, the number of **Trials** per task and the hypothesis, fixed before the first **Trial**.

**Preset**:
A ready-made setup for a common change: model comparison, harness comparison, harness upgrade, skill impact or memory impact. It names the one thing it varies and fills in the **Baseline**, the compared **Config versions** and the **Main tasks** of a **Plan**.
_Avoid_: template, wizard

**Comparison**:
One **Config version** set against the **Baseline** on the same **Tasks**. One planned before the **Run** gets a **Verdict**.
_Avoid_: matchup, contrast

**Exploratory comparison**:
Two **Config versions** of an **Experiment** compared with each other after the **Plan** was locked. The pair was never planned. It has figures and an interval but can never have a **Verdict**.

**Group**:
The **Tasks** of an **Experiment** that share a characteristic such as a grader type or what they measure. A way to split the figures of a **Comparison**. It has a **Verdict** of its own only when that was planned, and the plan then counts one more **Comparison**.
_Avoid_: slice, segment, bucket

**Experiment limit**:
The most any **Experiment** may use of one thing: time, tokens, **Trials** at once, container size or outside addresses. An admin sets it for the whole platform.
_Avoid_: quota, budget, cap

**Override**:
A setting of one **Experiment** whose value differs from its default. It is listed with the default beside it, and changes nothing outside that **Experiment**.
_Avoid_: customisation, tweak

**Limitation**:
What a reader of a **Verdict** has to know about how it was reached, such as an analysis setting that is looser than its default.
_Avoid_: caveat, disclaimer

**Run**:
One **Config version** on the selected **Tasks** from one **Task set version** in an **Experiment**.
_Avoid_: execution, batch

**Run order**:
The order in which the **Trials** of an **Experiment** start, fixed by a seed when its **Plan** is locked. It goes in **Rounds**, shuffled.
_Avoid_: queue, schedule

**Spending cap**:
The most an **Experiment** may spend before it pauses, in dollars or tokens. **Trials** already going may finish. Raising the cap lets the rest start.

**Run event**:
Something that happened to an **Experiment** while it ran, such as a rate limit, a retry or a pause, with its time and, when a person did it, who. It never tells whether a **Trial** passed.
_Avoid_: log entry, alert, notification

**Round**:
One **Trial** of every **Config version** in an **Experiment**, for the same **Task** and trial number, in a shuffled order.
_Avoid_: block, batch

**Trial**:
One go at one **Task** by one **Config version**. One that ends has exactly one **Trial result**, however many **Attempts** it took. One that had not ended when its **Experiment** was cancelled has none, and reads Cancelled.
_Avoid_: sample, episode, rollout

**Attempt**:
One execution of a **Trial** in its own container. A **Trial** has one, plus a new one each time a **Not scored** result is retried. Only the last decides the **Trial result**. Never a word for the **Trial** itself.
_Avoid_: retry (as a noun), rerun

**Trial terms**:
What one **Trial** may use, saved with it when it is made. This covers its time limit, processors, memory, disk and retries after platform faults. In an **Experiment** it includes the outside addresses and the step and token budgets of its **Config version**, all from the locked **Plan**.
_Avoid_: quota, resource config

**Trial result**:
The single outcome of a **Trial** that ended: passed, one of the failed results, or one of the not scored results. Cancelled is not one: a cancelled **Trial** has no result and is in no **Pass rate**.

**Not scored**:
A **Trial result** caused by the provider, the container, the **Judge** or a settings mismatch. Left out of the pass rate, never counted against a **Config**.
_Avoid_: infra error, skipped

**Trace**:
The full ordered record of a **Trial**.
_Avoid_: log, transcript

**Trace event**:
One entry in a **Trace**: a message, model call, tool call, tool result, memory event, skill event, limit or error.

### How it is scored

**Check**:
A deterministic grader on a **Task**: its type, what it looks at and the expected value.
_Avoid_: assertion, deterministic grader (in the UI)

**Rubric**:
A list of **Criteria** for one **Task**, with a pass mark.

**Criterion**:
One statement in a **Rubric**, simply met or not met, with a weight.

**Judge**:
The model that applies a **Rubric** to a reply. It never sees which **Config** it is scoring.
_Avoid_: LLM grader, evaluator

**Calibration**:
Checking a **Judge** against replies that people have labelled, before it may score anything.
_Avoid_: validation (of the judge)

**Rescore**:
Grading saved replies again after scoring changed, without repeating the **Trials**.
_Avoid_: regrade, rerun

**Pass rate**:
Passed **Trials** divided by scored **Trials**, for one **Task** and one **Config version**. Over several **Tasks** it is the mean of their pass rates, every **Task** counting the same.

**Verdict**:
Better, Worse, Inconclusive, Same or No verdict, for one comparison with the **Baseline**.
_Avoid_: result, outcome, winner

**Secondary figure**:
Cost per **Trial**, cost per passed **Task**, median time or tokens per **Trial**, for one **Config version** over all its scored **Trials** or those of one **Group**. It has an interval, stands beside a **Verdict** and never changes it.
_Avoid_: metric, KPI

**Statistical calibration**:
Feeding the comparison simulated results where the right answer is known, to see how often its **Verdicts** and intervals are right. Not the **Calibration** of a **Judge**.
_Avoid_: calibration (alone)

**Failure category**:
The kind of failure a failed **Trial** shows, such as a loop or a limit reached.

**Cross-check**:
The same **Task** version run on other **Configs**, started by a person from a failed **Trial** to test a hypothesis. Its trials never enter a **Verdict**.
_Avoid_: retry, rerun

**Diagnosis**:
The cause a person assigns to a failed **Trial**: model, harness, config, task or platform. The platform never assigns one.
_Avoid_: root cause, auto-label

### Review

**Review mode**:
How a **Task version** is checked before use: AI and human, AI only, human only, or none.

**Task review**:
A check of a task's prompt, its scoring and how well they match. It never marks replies.
_Avoid_: audit, grading review

### Chat and API

**Deployment**:
A named way to make a **Config version** available through Chat or the API in a **Project**. Each deployment has its own enabled state, access settings and usage limits.
_Avoid_: deployed agent, published agent

**Chat deployment**:
A **Deployment** for signed-in users who can chat in the **Project**.

**API deployment**:
A **Deployment** for applications, with its own endpoint and API keys. The deployment selects the **Config version** for every call.

**Playground**:
A place to try a saved **Config version** or unsaved settings in a private conversation without creating or changing a **Deployment**.

**Live config**:
The **Config version** currently serving an enabled **Deployment**. Two deployments can use the same version or change versions independently.

### Platform

**Network policy**:
What a **Trial's** container may reach: No internet, Limited (a list of allowed domains) or Internet. It never allows one trial container to reach another.
_Avoid_: sandbox mode, firewall setting

**Egress proxy**:
The only way out of a **Trial's** network under Limited or Internet. It applies that **Trial's** **Network policy** and records what was asked for.
_Avoid_: firewall, outbound gateway

**Canned model**:
A stand-in for the **Proxy link** that returns scripted replies, used only in tests. The **Harness** in a test is always real.
_Avoid_: fake harness, mock agent

**Proxy link**:
The one LiteLLM address the platform reaches every model through.
_Avoid_: provider, LiteLLM endpoint

**Model gateway**:
The platform's checkpoint between trial containers and the **Proxy link**.

**Version**:
A saved, numbered state of a config, task, rubric, check, model entry or judge, with a reason.

**Trail**:
The ordered record of every **Version** and who made it.
_Avoid_: audit log, history

**Project**:
A workspace with its own people, roles, budget and starting values.

**Role**:
A named set of permissions given to a person in a **Project**: Admin, Author, Reviewer, Engineer or Decision maker.

**Shared tasks**:
The **Tasks** present in every selected **Run** with the same question. Current scoring also requires a matching question today and the marks needed by today's rubric.

**Report**:
An **Experiment**'s recommendation, evidence, limitations and conclusion. Its draft can change. Each published version keeps the text and figures it had when published.

**Current scoring**:
The checks, rubric and judge in use today. Changed checks are applied to saved replies. A task that needs new judge marks stays out of the totals until it is rescored. A planned comparison shows the verdict of its official score version.

**Original scoring**:
The checks, rubric and judge used when a **Run** was first scored. Its figures and recorded verdict come from score version 1, even after a later rescore becomes official.

**Failure label**:
A rule's category, a suggestion with quotes from the trace, or a person's choice. The latest person's choice takes precedence. A suggestion alone never changes the category.

**Effective result**:
What a trial counts as under its official score and latest diagnosis. Its original attempt ending stays on record.

**Revised results**:
The comparison after a diagnosis or rescore, using the locked seed. It stands beside the recorded results.
