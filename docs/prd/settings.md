# Settings

Exported from Agent-Evals-PRD.xlsx. The workbook is the source; do not edit here.

| Settings |  |  |  |  |  |  |  |
|---|---|---|---|---|---|---|---|
| Applies to | Setting | Options | Default | Support by adapter | Notes | Feature | Tune per experiment |
| Adapter | Harness version | Any version installed for that adapter | Newest installed | One container image per version. | The config locks the exact build. A new version has its own capability entry. | HAR-06 | Yes, for each config |
| Adapter | Behaviour profile | Each agent's own, or one named profile for all | Each agent's own | All adapters take skills and instructions. Hermes also takes memory; OpenCode does not. | Memory mode and Skills only switch its content on or off. | PRJ-02 | Yes |
| Adapter | Memory mode | On, on from seed, shared across trials, off | On | Hermes: supported (MEMORY.md and USER.md). OpenCode: not supported, no built-in memory in its docs. | Off is a valid choice, for example where data may not be kept. Hermes loads memory when a session starts, so testing recall takes two sessions. | CFG-02 | Yes, for each config |
| Adapter | Skills | The harness's own plus the profile's, the profile's only, or off | The harness's own plus the profile's | SKILL.md folders. | Hermes comes with its own skills, so Off has to remove those too. | PRJ-05 | Yes, for each config |
| Adapter | Tools | Files, terminal, web search, code execution | The harness's own, without web | Hermes through toolsets, OpenCode through permissions. | Grouped by purpose, because tool names differ between harnesses. | CFG-01 | Yes, for each config |
| Adapter | Step budget | Whole number | 30 | Hermes through --max-turns, OpenCode through steps. | Counted by the model gateway. | CFG-01 | Yes, for each config |
| Model | LiteLLM proxy | One address and key | Read from .env | Through the model gateway. | If a name on the proxy is pointed at another model, old and new results no longer compare. | MOD-01 | No |
| Model | Model | Any registered model | OpenAI Luna | Through the model gateway. | The real model behind the name is recorded. | MOD-03 | Yes, for each config |
| Model | Temperature | Whatever the model allows | Model default | Applied by the model gateway. | Many current models fix it, reject it or ignore it. See the Model families sheet. | CFG-07 | Yes, where the model allows it |
| Model | Thinking effort | Whatever the model allows, such as low, medium or high | Model default | Applied by the model gateway. | High on one model is not the same as high on another. | CFG-07 | Yes, where the model allows it |
| Model | Max output tokens | Whole number, up to the model's own maximum | Model default | Applied by the model gateway. | Too short cuts answers off, which then count as failures. | CFG-07 | Yes, for each config |
| Model | Token budget | Whole number per trial | 200,000 | Enforced by the model gateway. | Counts every call, including background ones. | MOD-07 | Yes, up to the admin's limit |
| Task set | Agents | One or more agents in the project | All four |  | Every config runs every chosen agent, and results can be split by agent. | RUN-17 | Yes |
| Task set | Tasks used | All of the agents' tasks, by tag, or picked by hand | All of them |  | The main tasks decide the verdict, and at least 10 are needed. | RUN-01 | Yes |
| Task set | Trials per task (N) | 1 or more | 5 |  | More tasks helps more than more trials. See the Run size sheet. | CMP-06 | Yes, main tasks and the rest apart |
| Task set | Time limit | Minutes per trial | 10 |  | Waiting on a rate limit does not use up the agent's time. | RUN-06 | Yes, up to the admin's limit |
| Run | Concurrent trials | 1 or more | 4 |  |  | RUN-05 | Yes, also while it runs, up to the limit |
| Run | Retries after platform errors | 0 to 10 | 3 |  | Agent failures are never retried. | RUN-07 | Yes |
| Run | Container size | Processors, memory and disk | 2 processors, 4 GB, 10 GB |  | An agent that uses it all up has failed. | RUN-11 | Yes, up to the admin's limit |
| Run | Internet access | Off, or a list of addresses a task needs | Off |  | Any use shows on the report. | RUN-11 | Yes, from the admin's list |
| Analysis | Rubric pass mark | 0 to 100% | 80% |  |  | GRD-03 | Yes, locked at the start |
| Analysis | Minimum difference | None, or a number of points | None |  | With none set, every difference counts and no result is called Same. | CMP-01 | Yes, locked at the start |
| Analysis | Judge model | Any model on the LiteLLM proxy | Chosen at setup |  | It must be calibrated. | GRD-06 | Yes, any calibrated judge |
| Analysis | Maximum unscored trials | 0 to 100% | 5% of a config |  | Above this there is no verdict, because the missing trials may not be random. | RUN-06 | Yes. Looser is a limitation |
| Analysis | Confidence level | 90%, 95% or 99% | 95% |  | Fixed before the run. A higher level needs more tasks. | CMP-02 | Yes. Looser is a limitation |
| Analysis | Group results by | By agent, grader or what a task measures, or off | By agent |  | A group with fewer than 10 tasks gets no verdict. | CMP-09 | Yes |
| Inspection | Trace detail | Full, or without tool output | Full |  | Results, scores, final answer and cost are always kept. | INS-07 | Yes |
| Inspection | Retained files | Every changed file, failed trials only, or none | Every changed file |  | Comparing two trials side by side needs the files. | INS-07 | Yes |
| Inspection | AI failure suggestions | On or off | Off |  | Adds a little cost. | FAL-02 | Yes |
| Review | AI reviewer | Any approved model | Same as the judge |  | Checks prompts, rubrics and graders. | AUD-05 | No |
| Review | Review mode | AI + human, AI only, human only or none | AI + human |  | The project sets the start, and authors change it on any task. | AUD-04 | No. Set on the task |
| Review | Incomplete review | Block the experiment, warn on its results, or only record it | Block |  |  | AUD-04 | No |
| Chat and API | Calls per minute | 1 or more | 20 |  |  | CHT-05 | No |
| Chat and API | Daily spend limit | Dollars, for each agent | $2 |  | Counts towards the project budget. | CHT-05 | No |
| Platform | Default model | Any approved model | Chosen at setup |  | Drafts validation JSON and suggests failure categories. | MOD-06 | No |
| Review checks |  |  |  |  |  |  |  |
| Check | Requirement | Without a rubric | Pass condition | Feature |  |  |  |
| Prompt | The prompt is clear, and the task can be done from it. | Same | Issues resolved, or accepted with a reason | AUD-01 |  |  |  |
| Scoring | Each criterion can be marked consistently. | Each grader can be passed and failed. | Issues resolved, or accepted with a reason | AUD-02 |  |  |  |
| Alignment | Everything requested is scored, and nothing else. | Same | Issues resolved, or accepted with a reason | AUD-03 |  |  |  |
| Account settings |  |  |  |  |  |  |  |
| Setting | Controls | Options | Default | Notes | Feature |  |  |
| Sign-up | Who can create an account | Open with approval, chosen email domains, or invitation only | Open with approval | With approval, a new account can do nothing until an admin gives it a role. | ACC-02 |  |  |
| Password | Shortest one allowed | 8 characters or more | 12 characters | Common and leaked passwords are refused. | ACC-02 |  |  |
| Failed tries | When sign-in is paused | Number of tries and minutes | 10 tries, then 15 minutes | Counted per account and per address, so one person cannot lock out another for long. | ACC-02 |  |  |
| Session | How long a sign-in lasts | Hours or days | 7 days | Ends at once when a password changes or an account is deactivated. | ACC-02 |  |  |
| Links | How long emailed links work | Minutes, hours or days | Confirm 24 hours, reset 1 hour, invitation 7 days | Each link works once. | ACC-05 |  |  |
| Experiment limits |  |  |  |  |  |  |  |
| Setting | Controls | Options | Default | Notes | Feature |  |  |
| Time | Longest time limit for one trial | Minutes | 30 |  | RUN-16 |  |  |
| Tokens | Largest token budget for one trial | Whole number | 500,000 |  | RUN-16 |  |  |
| Concurrent trials | Maximum trials one experiment may run together | Whole number | 8 |  | RUN-16 |  |  |
| Container | Largest container | Processors, memory and disk | 4 processors, 8 GB, 20 GB | Largest size times concurrent trials must fit the machine. | RUN-16 |  |  |
| Addresses | Outside addresses an experiment may open | A list | Empty |  | RUN-16 |  |  |
| Capability map |  |  |  |  |  |  |  |
| Part | What it holds |  |  |  | Feature |  |  |
| Entry | One per harness version and one per model family, with overrides for single models, plus optional entries for a specific adapter and model pair. |  |  |  | CFG-06 |  |  |
| Setting | Supported, not supported, conditional or unknown; allowed values or limits; the default; what the provider does with a bad value; and the source. |  |  |  | CFG-06 |  |  |
| Applied by | Whether the adapter or the model gateway puts the setting into effect. |  |  |  | CFG-05 |  |  |
| Rule | A value must be allowed by both the adapter and the model. The narrower limit wins, and a pair entry overrides both. |  |  |  | CFG-07 |  |  |
| Unknown | Treated as not allowed until it is looked up, tested or set by hand, so nothing is ignored silently. |  |  |  | CFG-08 |  |  |
| Files | In capability-map/: adapters.json and model-families.json (prebuilt), new-model-template.json (blank form) and capability.schema.json (checks every entry). |  |  |  | MOD-02 |  |  |
