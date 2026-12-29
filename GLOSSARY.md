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

**Model family**:
A group of models that share the same supported settings.

**Capability map**:
The record of which settings each **Adapter** and **Model family** supports.
_Avoid_: validation JSON, compatibility matrix

**Model config**:
A named, reusable choice of model and settings for individual calls in a **Project**.

**Model config version**:
A fixed **Version** of a **Model config**. It specifies one **Version** of a **Model entry**, temperature, thinking effort, maximum output tokens and an optional timeout for proxy requests.

**Harness config**:
A named, reusable setup in a **Project** that defines how a **Harness** handles a **Task** or conversation. It owns the instructions, tools, **Skills**, memory and execution budgets.
_Avoid_: agent profile, behaviour profile, behaviour model

**Harness config version**:
A fixed **Version** of a **Harness config** for one **Harness build**. It includes the instruction text, tool selection, skill settings and **Skill** versions, **Memory mode**, optional **Seed memory** version and step and token budgets.

**Config**:
One **Model config version** paired with one **Harness config version** from the same **Project**. In an **Experiment**, the settings in effect include any **Overrides** chosen for that combination.
_Avoid_: config version, agent, variant, arm, candidate

**Skill**:
A reusable set of instructions and supporting files selected within a **Harness config** for a particular kind of work.

**Seed memory**:
Starting content selected within a **Harness config** for a **Memory mode** that uses it.

**Comparison matrix**:
The combinations of **Harness configs**, **Model configs** and variations of their settings considered for an **Experiment**. A cell identifies one combination across all selected dimensions.

**Baseline**:
The **Config** chosen as the overall reference for an **Experiment**. A **Comparison** can also use another **Config** as its reference to isolate a change.

**Memory mode**:
How memory carries over under a **Harness config**: on, on from seed, shared, or off. Off is a valid choice, never a failure.

### What is run

**Task**:
One piece of work with a question, reasoning, answer and scoring. Each **Task** belongs to exactly one **Task set** from its first draft, and a copy in another set is a separate task with its own history.
_Avoid_: test case, sample, prompt

**Tag**:
The focus of a **Task** (such as file analysis) or what it measures (memory, skill or control).
_Avoid_: label, category

**Question**:
The instructions and files presented to the **Harness** at the start of a **Task** and at each **TaskStep**.

**TaskStep**:
One instruction in the ordered sequence of a **Task**. Each **TaskStep** requires a **Check**, a **Rubric**, or both, and may introduce files and set limits within the **Trial terms**.
_Avoid_: model call, turn

**Step budget**:
The maximum number of model calls the **Harness** may make. A single **TaskStep** can use several calls.

**Reasoning**:
Why an answer is right, written by the author for the **Judge**.

**Answer**:
The author's reference solution or one example of a passing reply. Different replies can satisfy the same **Rubric**.

**Session**:
One conversation within a **Trial**. Consecutive **TaskStep** instructions in the same **Session** share conversation history. The author controls workspace resets separately.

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
The selected combinations, the **Baseline**, the planned **Comparisons**, the **Main tasks**, the number of **Trials** per task and the hypothesis, fixed before the first **Trial**.

**Preset**:
A ready-made setup for a common change: model comparison, harness comparison, harness upgrade, skill impact or memory impact. It names the one thing it varies and fills in the **Baseline**, the compared **Configs** and the **Main tasks** of a **Plan**.
_Avoid_: template, wizard

**Comparison**:
One **Config** set against another on the same **Tasks**. A planned comparison identifies both sides before the **Plan** is locked and receives a **Verdict**.
_Avoid_: matchup, contrast

**Exploratory comparison**:
Two **Configs** of an **Experiment** compared with each other after the **Plan** was locked. The pair was never planned. It has figures and an interval but can never have a **Verdict**.

**Group**:
The **Tasks** of an **Experiment** that share a characteristic such as a grader type or what they measure. A way to split the figures of a **Comparison**. It has a **Verdict** of its own only when that was planned, and the plan then counts one more **Comparison**.
_Avoid_: slice, segment, bucket

**Experiment limit**:
The most any **Experiment** may use of one thing: time, tokens, **Trials** at once, container size or outside addresses. An admin sets it for the whole platform.
_Avoid_: quota, budget, cap

**Override**:
A change to an experiment default or a setting of a selected **Config** for that **Experiment** only. Both the starting value and the chosen value are recorded.
_Avoid_: customisation, tweak

**Limitation**:
What a reader of a **Verdict** has to know about how it was reached, such as an analysis setting that is looser than its default.
_Avoid_: caveat, disclaimer

**Run**:
One distinct **Config** after **Overrides**, evaluated on the selected **Tasks** from one **Task set version** in an **Experiment**. Selections with identical effective settings share a run.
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
One **Trial** from every **Run** in an **Experiment**, for the same **Task** and trial number, in a shuffled order.
_Avoid_: block, batch

**Trial**:
One go at one **Task** by one **Config**. One that ends has exactly one **Trial result**, however many **Attempts** it took. One that had not ended when its **Experiment** was cancelled has none, and reads Cancelled.
_Avoid_: sample, episode, rollout

**Attempt**:
One execution of a **Trial** in its own container. A **Trial** has one, plus a new one each time a **Not scored** result is retried. Only the last decides the **Trial result**. Never a word for the **Trial** itself.
_Avoid_: retry (as a noun), rerun

**Trial terms**:
What one **Trial** may use, saved with it when it is made. This covers its time limit, processors, memory, disk and retries after platform faults. In an **Experiment** it includes the outside addresses and the step and token budgets of its **Harness config version** after **Overrides**, all from the locked **Plan**.
_Avoid_: quota, resource config

**Trial result**:
The single outcome of a **Trial** that ended: passed, one of the failed results, or one of the not scored results. Cancelled is not one: a cancelled **Trial** has no result and is in no **Pass rate**.

**Not scored**:
A **Trial result** excluded from the **Pass rate** because of a provider, container, **Judge**, **Task** or platform fault, or a settings mismatch.
_Avoid_: infra error, skipped

**Trace**:
The full ordered record of a **Trial**.
_Avoid_: log, transcript

**Trace event**:
One entry in a **Trace**: a message, model call, tool call, tool result, memory event, skill event, limit or error.

### How it is scored

**Oracle**:
An agent a user runs to review a **Task** and its **Rubric**. The same agent can act as the **Judge** in a separate grading step and investigate a failure after grading.

**Check**:
A deterministic test of an observable requirement of a **Task** or **TaskStep**, such as a file's contents or the result of a unit test.
_Avoid_: assertion, deterministic grader (in the UI)

**Rubric**:
The weighted **Criteria**, required conditions and pass mark that define success for a **Task** or **TaskStep**. Many different replies can meet them.

**Criterion**:
One statement in a **Rubric**, simply met or not met, with a weight.

**Judge**:
The grading role in which a model applies a **Rubric** to one **Trial**'s reply and relevant files. It records evidence for each **Criterion** without seeing which **Config** produced the work.
_Avoid_: LLM grader, evaluator

**Calibration**:
Checking a **Judge** against replies that people have labelled, before it may score anything.
_Avoid_: validation (of the judge)

**Rescore**:
Applying revised scoring to saved replies and workspace changes. If revised scoring requires a skipped **TaskStep**, the **Task** needs a new run.
_Avoid_: regrade, rerun

**Pass rate**:
Passed **Trials** divided by scored **Trials**, for one **Task** and one **Config**. Over several **Tasks** it is the mean of their pass rates, every **Task** counting the same.

**Verdict**:
Better, Worse, Inconclusive, Same or No verdict, for one planned **Comparison** against its chosen reference.
_Avoid_: result, outcome, winner

**Secondary figure**:
Cost per **Trial**, cost per passed **Task**, median time or tokens per **Trial**, for one **Config** over all its scored **Trials** or those of one **Group**. It has an interval, stands beside a **Verdict** and never changes it.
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
The recorded cause of a failed **Trial**. An **Oracle** or authorized person can assign a model, **Harness**, **Config**, **Task** or platform fault. A human can override the **Oracle**.
_Avoid_: root cause, auto-label

### Review

**Review mode**:
How a **Task version** is checked before use: AI and human, AI only, human only, or none.

**Task review**:
A check of a task's prompt, its scoring and how well they match. It never marks replies.
_Avoid_: audit, grading review

### Chat and API

**Deployment**:
A named way to make a **Config** available through Chat or the API in a **Project**. Each deployment has its own enabled state, access settings and usage limits.
_Avoid_: deployed agent, published agent

**Chat deployment**:
A **Deployment** for signed-in users who can chat in the **Project**.

**API deployment**:
A **Deployment** for applications, with its own endpoint and API keys. The deployment selects the **Config** for every call.

**Playground**:
A private place to try either side of a **Config**, adjust settings and replay conversations independently of a **Deployment**.

**Live config**:
The **Config** currently serving an enabled **Deployment**. Two deployments can share a **Config** or switch independently.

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
A saved, numbered state of a **Model config**, **Harness config**, **Skill**, **Seed memory**, **Task**, **Rubric**, **Check**, **Model entry** or **Judge**, with a reason.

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
