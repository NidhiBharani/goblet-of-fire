# Overview

Exported from Agent-Evals-PRD.xlsx. The workbook is the source; do not edit here.

| Goblet of Fire: product requirements |  |  |  |  |  |
|---|---|---|---|---|---|
| An AI agent is a harness plus a model. After any change to either, did it get better, worse, or can't we tell, and how sure are we? The platform runs the same tasks before and after, repeats them, and answers with evidence that can be opened and checked. |  |  |  |  |  |
| Sheets |  |  |  |  |  |
| Users | Roles and workflows |  |  |  |  |
| User stories | What each user needs, and the screen that covers it |  |  |  |  |
| Permissions | What each role may do |  |  |  |  |
| Rules | States, results, verdicts, memory, trace events, emails and versions |  |  |  |  |
| Sample tasks | The 32 tasks that ship with it |  |  |  |  |
| Features | Scope, acceptance criteria and priority |  |  |  |  |
| Settings | Settings, defaults and limits |  |  |  |  |
| Model families | Supported settings by model family |  |  |  |  |
| Coverage | Brief, whiteboard and decisions matched to features |  |  |  |  |
| Run size | Sample size and statistical power |  |  |  |  |
| Assumptions | Decisions, assumptions and checked facts |  |  |  |  |
| Storyboard | 38 screens on a design canvas |  |  |  |  |
| User stories |  |  |  |  |  |
| User | Must | Should | Could | Total |  |
| Everyone | 8 | 1 | 0 | 9 |  |
| Platform maintainer | 23 | 9 | 0 | 32 |  |
| Task and rubric author | 17 | 1 | 0 | 18 |  |
| Task reviewer | 7 | 0 | 0 | 7 |  |
| Agent engineer | 43 | 7 | 0 | 50 |  |
| Decision maker | 6 | 3 | 0 | 9 |  |
| Total | 104 | 21 | 0 | 125 |  |
| Features |  |  |  |  |  |
| Area | Must | Should | Could | Not now | Total |
| Accounts | 6 | 3 | 0 | 1 | 10 |
| Projects | 5 | 1 | 0 | 0 | 6 |
| Adapters | 6 | 0 | 0 | 0 | 6 |
| Models | 7 | 0 | 0 | 0 | 7 |
| Configs | 8 | 1 | 0 | 0 | 9 |
| Tasks | 6 | 1 | 0 | 0 | 7 |
| Grading | 6 | 1 | 0 | 0 | 7 |
| Task review | 10 | 0 | 0 | 0 | 10 |
| Execution | 12 | 5 | 0 | 1 | 18 |
| Comparison | 10 | 0 | 0 | 0 | 10 |
| Versions and runs | 8 | 0 | 0 | 0 | 8 |
| Run inspection | 5 | 2 | 0 | 0 | 7 |
| Failure analysis | 0 | 2 | 0 | 0 | 2 |
| Reporting | 3 | 2 | 0 | 2 | 7 |
| Chat and API | 5 | 0 | 0 | 0 | 5 |
| Platform | 6 | 3 | 0 | 1 | 10 |
| Total | 103 | 21 | 0 | 5 | 129 |
| Terms |  |  |  |  |  |
| Harness | The program around the model: its loop, tools, skills, memory and prompts. An adapter connects it here. |  |  |  |  |
| Config | One harness version, one model and one set of settings. This is what gets compared. |  |  |  |  |
| Agent | A kind of work, such as a shop assistant: a behaviour profile and the tasks that test it. |  |  |  |  |
| Behaviour profile | Seed memory, skills and instructions. |  |  |  |  |
| Main tasks | The tasks that decide the verdict. The rest check that nothing else got worse. |  |  |  |  |
| Trial | One attempt at one task by one config. |  |  |  |  |
| Run | One config version on one task set, in one experiment. |  |  |  |  |
| Version | A saved, numbered state of a config, task, rubric, check, model or judge, with a reason. |  |  |  |  |
| Question, reasoning, answer | The prompt, why an answer is right, and the reference solution or an example that passes. |  |  |  |  |
| Trace | The full record of a trial. |  |  |  |  |
| Rubric and judge | A rubric is a list of criteria, each met or not met. A judge is the model that applies it. |  |  |  |  |
| Live config | The config an agent's chat and API use. |  |  |  |  |
| Model gateway | The platform's checkpoint between the containers and the one LiteLLM link. |  |  |  |  |
