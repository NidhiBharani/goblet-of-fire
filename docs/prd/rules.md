# Rules

Exported from Agent-Evals-PRD.xlsx. The workbook is the source; do not edit here.

| Rules |  |  |  |  |
|---|---|---|---|---|
| States |  |  |  |  |
| Thing | State | What it means | Who moves it here | Can become |
| Account | Unconfirmed | Signed up, but the email address is not confirmed. | The person, by signing up | Pending, or removed when the link expires |
| Account | Pending | Confirmed, but with no role. Sees only the access pending page. | The person, by confirming | Active, or removed if an admin declines |
| Account | Active | Has at least one role. | An admin, or an accepted invitation | Pending if the last role is removed, deactivated |
| Account | Deactivated | Cannot sign in. Their work keeps their name. | An admin | Active |
| Model | Discovered | Listed by the proxy, not yet usable. | The platform, on refresh | Draft |
| Model | Draft | Has settings from a family, the template or a web draft. | The platform or an admin | Approved |
| Model | Approved | Can be used in configs. | An admin | Disabled, retired |
| Model | Disabled | Cannot be used in new runs. Past results stay. | An admin | Approved |
| Model | Retired | The provider has withdrawn it, or the proxy no longer lists it. | The platform, on refresh | Discovered, if it returns |
| Task version | Draft | Being written, or failed validation. | An author | In review, not reviewed |
| Task version | In review | It cannot be edited. | An author, by sending it | Accepted, changes requested, draft if withdrawn |
| Task version | Changes requested | Has changes to make. | The AI in AI only, or the reviewer | Draft |
| Task version | Accepted | Passed its review. This version never changes. | The AI in AI only, or the reviewer | Replaced |
| Task version | Not reviewed | Set to no review. It can be used, and results say so. | An author | Replaced |
| Task version | Replaced | A newer version is in use. Past results keep this one. | The platform | None |
| Judge model | Not calibrated | Cannot score anything. | The platform | Eligible |
| Judge model | Eligible | Agrees with people often enough. | The platform, after calibration | Not calibrated, if the model behind it changes |
| Config version | Draft | Being changed by one person. Nobody else sees it. | An engineer | Saved |
| Config version | Saved | Has a number and a reason, and never changes. An edit makes a new version. | An engineer, by saving | Archived |
| Experiment | Draft | Being set up. Costs nothing. | An engineer | Running |
| Experiment | Running | Trials are waiting or going. Setup and hypothesis are locked. | Its owner | Paused, completed, cancelled |
| Experiment | Paused | No new trials start. By hand, at the cap, or when the proxy stays down. | Its owner or the platform | Running, cancelled |
| Experiment | Completed | Every trial has a result, and the verdict is worked out. | The platform | Archived |
| Experiment | Cancelled | Stopped for good. Finished trials can be read, but there is no verdict. | Its owner or an admin | Archived |
| Live config | Live | The one an agent's chat and API use. | Anyone with config.live | Previous |
| Live config | Previous | Replaced by another. | The platform | Live, if it is restored |
| Anything in this list | Archived | Hidden from lists, with nothing lost. Accounts are deactivated instead. | Its owner or an admin | What it was before |
| Trial results |  |  |  |  |
| Result, exactly one per trial | Counts as | When | Retried |  |
| Passed | Pass | The task's scoring rule was met. | No |  |
| Failed: wrong result | Failure | The agent finished, but the scoring rule was not met. | No |  |
| Failed: out of steps, tokens or time | Failure | The agent reached its limit. What it left behind is still graded and shown, but the trial fails. | No |  |
| Failed: harness crash | Failure | The harness stopped by itself, with the container and provider working. | No |  |
| Failed: broke its own container | Failure | The agent used up the memory or disk it was given, or damaged its own workspace. | No |  |
| Failed: model refused or ran out of context | Failure | The model declined the task, or the conversation grew past its limit. | No |  |
| Not scored: provider fault | Left out | The model could not be reached or kept refusing for reasons unrelated to the request. | Up to 3 times |  |
| Not scored: container fault | Left out | The container could not start, or the machine itself failed. | Up to 3 times |  |
| Not scored: judge fault | Left out | The judge gave no usable answer. The output is kept, so only the grading is repeated. | Grading only, up to 3 times |  |
| Not scored: settings mismatch | Left out | The model was called with settings that differ from the config. | No, someone must fix it |  |
| Verdict method |  |  |  |  |
| Step | What happens |  |  |  |
| 1. Lock the plan | Baseline, comparisons, main tasks, N and hypothesis are fixed before the first trial. |  |  |  |
| 2. Score each trial | Pass or fail, from the task's scoring rule. |  |  |  |
| 3. Pass rate per task | Passed trials divided by scored trials, for each config. A task needs more than half its trials scored in both configs, or it is left out of both. |  |  |  |
| 4. Difference per task | The other config's pass rate minus the baseline's. The headline is the average over the main tasks. |  |  |  |
| 5. Effect size | An interval from 10,000 resamples of tasks, and of trials within each task. If no task differs at all, the resamples would show no doubt, so the limit is set at about 3 divided by the number of tasks. |  |  |  |
| 6. Significance | A paired permutation test: the sign of each task's difference is flipped at random. With several comparisons, p-values are corrected with the Holm method, and intervals use the matching level. |  |  |  |
| 7. Verdict | Better or Worse when the corrected p-value is below 0.05, or the level set for this experiment. Otherwise Inconclusive, with the largest gap the interval still allows. The test decides; the interval shows the size. |  |  |  |
| 8. Other tasks | The other tasks are shown separately as a check that nothing else got worse. They get no verdict of their own. |  |  |  |
| 9. No verdict | Fewer than 10 main tasks, more than 5% of either config's trials not scored, unless tuned, a result that would flip if the missing trials were failures, shared memory, or a cancelled run. |  |  |  |
| 10. Same | Only if a minimum difference was set before the run, and the whole interval lies inside it. |  |  |  |
| Secondary figures | Rubric score, cost, time and tokens are shown with intervals. They never change the verdict. |  |  |  |
| Memory modes |  |  |  |  |
| Memory mode | Carries over | Starts with | On a harness without memory |  |
| On (default) | Between the sessions of one trial only. | Nothing. The harness can save memory as it works. | Not available |  |
| On, from seed | Between the sessions of one trial only. | The profile's seed memory. Chosen automatically when the profile has some. | Not available. The config must say it runs without the seed, and this shows as a difference |  |
| Shared | From each trial to the next, within one config of one experiment. | The seed, if there is one, for the first trial. | Not available |  |
| Off | Nothing. | Nothing. The profile's seed is ignored, and so is any search of past conversations. | The only choice |  |
| Trace events |  |  |  |  |
| Event | Reported by | What is saved |  |  |
| Session started, session ended | Every adapter | Session number, harness version, settings used and the reason it ended. |  |  |
| Message | Every adapter | Who sent it and the full text, including the model's visible reasoning when the provider returns it. |  |  |
| Model call | Recorded by the platform, not the adapter | Model name asked for, real model, settings sent, tokens, cost, time and any retry. |  |  |
| Tool call, tool result | Every adapter | Tool name, purpose group, arguments, result, success or error, and time. |  |  |
| Memory loaded, memory written | Only where the harness has memory | The exact text loaded at session start, and each change with before and after. |  |  |
| Skill offered, skill used | Every adapter | Which skills the agent could see, and which it opened, with their version. |  |  |
| Limit reached | Every adapter | Which limit, its value and the step it happened on. |  |  |
| Error | Every adapter | What failed, where, and whether it was the harness, provider or container. |  |  |
| Failure categories |  |  |  |  |
| Category | Decided by | Rule, first match wins |  |  |
| Harness crash | Rule | The harness stopped by itself. |  |  |
| Loop | Rule | The same tool was called with the same arguments three or more times with the same result. |  |  |
| Limit reached | Rule | The trial reached its step, token or time limit without looping. |  |  |
| Invalid tool arguments | Rule | Three or more calls, or the last one, named a tool that does not exist or had arguments that were refused. |  |  |
| Stopped early | Rule | The agent stopped with under a quarter of its steps used, without the required output. |  |  |
| Graders disagree | Rule | Two graders on the same trial point in opposite directions. |  |  |
| Wrong tool | AI suggestion | A tool was used that could not have done the job, while a suitable one was available. |  |  |
| Unknown | Person | None of the above. Listed for a person to label. |  |  |
| Emails |  |  |  |  |
| Email | Can be switched off | Sent when | Goes to |  |
| Email confirmation | No | Someone signs up or changes their email. | That person |  |
| Password reset | No | Someone asks to reset it. | That person |  |
| Invitations | No | An admin invites them. | The invited person |  |
| Access changes | No | A role is given or removed, or the account is deactivated. | That person |  |
| Access requests | Yes | A new sign-up confirms their address. | Admins |  |
| Review requests | Yes | An author sends it, or a review is passed to them. | The reviewer |  |
| Review outcomes | Yes | The review is finished. | Its author |  |
| Experiment status | Yes | It finishes, reaches its cap, or cannot reach the proxy. | Its owner |  |
| Shared pages | Yes | A person sends a report, trial or review from the platform. | The chosen person |  |
| Model changes | Yes | A name on the proxy now points to a different model, or a model was retired. | Admins |  |
| Budget alerts | Yes | A project has used most of its budget. | Admins |  |
| Live config changes | Yes | Someone makes a config live or puts an earlier one back. | Engineers and decision makers in the project |  |
| Results affected | Yes | A question, rubric, check, judge or model that your experiment used has a new version. | The owner of the experiment |  |
| Setting precedence |  |  |  |  |
| Level, the last one set wins | Set by | What it covers |  |  |
| 1. Platform | An admin | The defaults on the Settings sheet, and the outer limits that nothing below can pass. |  |  |
| 2. Project | An admin | The project's own starting values. |  |  |
| 3. Baseline | The engineer | The config the experiment starts from, usually the live one. |  |  |
| 4. Experiment | The engineer | Anything changed for this experiment. It applies here only, shows on the report and can be reset. |  |  |
| Fixed rules |  |  |  |  |
| Fixed | Feature | Why |  |  |
| Every config gets the same tasks and the same number of trials | RUN-01 | Otherwise the difference could come from the tasks. |  |  |
| The plan locks when the run starts | RUN-01 | Otherwise the question could be changed to fit the answer. Only the spending cap and concurrent trials can change later. |  |  |
| Every trial has its own container | RUN-04 | Otherwise one trial could affect the next. Shared memory is the one exception, and it gives no verdict. |  |  |
| The judge never sees the config | GRD-04 | Otherwise it could favour one. |  |  |
| A verdict needs 10 main tasks, and is corrected for the number of comparisons | CMP-07 | Otherwise luck would look like a result. |  |  |
| Nobody reviews their own task | AUD-06 | Otherwise a mistake could pass unseen. In AI only, the author may dismiss an issue the AI found, and the reason shows on the results. |  |  |
| Go-live checks |  |  |  |  |
| Check | Outcome | When |  |  |
| Config can run | Refused | The model is retired or disabled, the harness version failed its test kit, or a setting is not allowed. |  |  |
| Harness uses the whole profile | Confirm | Something is left out, such as seed memory on a harness without memory. |  |  |
| Versioned items and effect of a change |  |  |  |  |
| Thing | A new version starts when | What it holds | Effect on earlier results | Feature |
| Config | An engineer saves a change. | Harness build, model, settings and profile. | Kept. The new version needs its own runs. | VER-01 |
| Model entry | An admin saves a change, or the proxy reports another model. | Limits, price, and the real model behind the name. | Kept, with the version they ran with. | MOD-03 |
| Harness build | An admin installs a build. | The build and the settings it supports. | Kept. Configs stay on the build they locked. | HAR-06 |
| Profile, skill or seed memory | An engineer saves a change. | Its text and files. | Kept. Configs stay on the version they used. | PRJ-05 |
| Task: question | Its author saves a change. | The prompt, its sessions and the starting files. | That task has to be rerun. Runs before and after are not compared on it. | VER-04 |
| Task: reasoning | Its author saves a change. | Why an answer is right, written for the judge. | Saved replies can be rescored. | VER-04 |
| Task: answer | Its author saves a change. | The reference solution, or an example reply that passes. | Saved replies can be rescored. | VER-04 |
| Task: criteria | Its author saves a change. | Each criterion with its weight, its examples and the pass mark. | Saved replies can be rescored. | VER-04 |
| Task: checks | Its author saves a change. | Each deterministic grader: its type, what it looks at and the expected value. | Saved replies can be rescored, free of charge. | VER-04 |
| Judge | An admin chooses another one that is calibrated. | The model that marks rubrics. | Saved replies can be rescored. | GRD-05 |
| Task set | An author publishes it. | The task versions it holds. | Runs are compared on the tasks that both sets share. | VER-08 |
