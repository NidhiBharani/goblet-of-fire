# Assumptions

Exported from Agent-Evals-PRD.xlsx. The workbook is the source; do not edit here.

| Assumptions |  |  |  |
|---|---|---|---|
| Decided = your answers. Assumed = stands unless you change it. Checked = confirmed in the product's documentation. |  |  |  |
| Status | Statement | Rationale | Feature |
| Decided | Everyone signs in with their own account. They can sign up themselves and send email from the platform. | It also proves that a task was reviewed by someone else. | ACC-02 |
| Decided | The platform maintainer's admin account is created automatically on setup. | Its address comes from .env, and the password is set through a one-time link, so no default password exists. | ACC-01 |
| Decided | Access follows roles: a permission is given to a role, and a role to a person. | The full list is on the Permissions sheet. | ACC-04 |
| Decided | Everything about an experiment can be tuned for that experiment, not only at setup. | Setup only gives starting values. A few rules stay fixed, because a verdict would not be fair without them. | RUN-15 |
| Decided | The judge is reached through the LiteLLM proxy. Which model sits behind it does not matter. | The real model is still recorded with every score, because swapping it can change results. | GRD-04 |
| Decided | Any difference can matter. There is no minimum gap. | 95% against 99% is five times fewer failures. So no gap is dismissed as small, and an unclear result says Inconclusive instead of Same. | CMP-01 |
| Decided | There is one LiteLLM proxy link. Models are discovered behind it and managed in the platform. | The platform's own model gateway sits in front of it, so containers never hold the real key and every call is counted and recorded. | MOD-01 |
| Decided | A new model can be registered from a template, or drafted from the web by the platform's default model. | A wrong limit would spoil results unnoticed, so every value keeps its source and a person approves the draft. | MOD-06 |
| Decided | A JSON capability map in the database, edited from the UI, says what each adapter and model supports. | Not every model and harness supports every setting. Runs keep the map version they used, so a later edit cannot change what a past result meant. | CFG-06 |
| Decided | Every harness lives in one adapter section and uses one set of settings. | Features and user stories are written for "an adapter". Hermes and OpenCode are named only where they differ, or when they are being compared. | HAR-03 |
| Decided | Memory is on by default, and the harness comparison runs each harness on its own defaults. | That is how people use them. OpenCode has no memory, so memory may be part of the gap between harnesses. | RUN-02 |
| Decided | The platform runs on one machine, with a temporary Docker container for each trial. | Deleting the container deletes its files and memory, so nothing can leak into the next trial. Only the shared memory mode is kept outside it. | RUN-04 |
| Decided | What gets compared is harness x model x setting. Agents are one way to split the results. | Where a config is used never changes its result. | CFG-01 |
| Decided | Memory off is a valid choice, and never a failure category. | Some data may not be kept between sessions, for example on a private cluster. | CFG-02 |
| Decided | Each task sets its own review: AI + human, AI only, human only or none. Any task can be reviewed. | Checking can fit what the task is worth. | AUD-04 |
| Decided | A reviewer checks the prompt, the scoring and how well they match, and never marks replies. | Marking replies is the judge's job. | AUD-06 |
| Decided | In AI only, the author can dismiss an issue the AI found, with a reason. | Otherwise a mistaken AI could block a task for good. | AUD-05 |
| Decided | The judge is checked separately, against a small set of replies that people have labelled. | The brief asks for evidence that the judge can be trusted. | GRD-06 |
| Decided | Any config can be tried in a chat, and the API serves the same config. | It is the live test of what an app would get. | CHT-01 |
| Decided | The harness, model and settings are visible to anyone who can chat. Only the inner steps need a permission. | A config's name is not a secret. | CHT-02 |
| Decided | Everything that can change keeps versions: model, harness, settings, question, reasoning, answer, criteria and checks. | Any result can be traced to the change behind it. | VER-01 |
| Decided | Every run is kept, and all runs open in the same view. | Progress only shows when the same things are measured the same way. | VER-07 |
| Decided | Each user can improve their own part in their own way. | An author works on tasks, an engineer on configs, a reviewer on what changed. Nobody waits for the others. | VER-05 |
| Assumed | A new sign-up has no access until an admin gives them a role. | Otherwise anyone who can reach the sign-up page could spend money on model calls. | ACC-04 |
| Assumed | Roles are given per project. Only Admin covers the whole platform. | Someone can be an engineer on one project and a reviewer on another. | ACC-04 |
| Assumed | docker compose also starts a local test inbox, used until a mail server is set. | Sign-up and invitations then work on a first start with no mail account. That inbox does not deliver to real addresses. | ACC-05 |
| Assumed | Loosening an analysis setting is allowed, but shows as a limitation on the report. | Everything can be tuned as you asked, and a reader can still see what was relaxed. | CMP-10 |
| Assumed | A behaviour profile is one of the settings that can be compared. | By default each agent uses its own. | PRJ-02 |
| Assumed | The sample set cannot give a verdict on a skill by itself. | It has 4 skill tasks and a verdict needs at least 10. The skill preset shows what changed, marked as indicative. | RUN-02 |
| Assumed | The sample shop assistant works for an online shop. | Refunds, complaints and stock are easy to check. Another business only means different task files. | TSK-04 |
| Assumed | A rubric belongs to one task, and each criterion is simply met or not met. | People agree more easily on yes or no than on a scale, and the score can be checked by hand. | GRD-02 |
| Assumed | A harness crash counts as an agent failure. | The harness is part of what is being tested. Leaving its crashes out would make an unstable harness look better. | RUN-06 |
| Assumed | Engineers do not see reference solutions unless they are also authors. | Otherwise skills and seed memory could be tuned to the answers without anyone noticing. | ACC-04 |
| Assumed | Containers have no internet access unless a task asks for it. | It keeps results repeatable, and keeps an agent with a terminal away from the rest of the machine and network. | RUN-11 |
| Assumed | All three axes are supported and preset. The experiment for the brief is memory on against memory off: two configs, run and written up on its own. | The brief asks for two configs that differ on one axis. Memory has the fewest other causes, because the harness and model stay the same. With one comparison the interval stays at 95%. The harness and model comparisons follow as separate experiments. The storyboard shows all three together to show what the product can do. | RUN-02 |
| Assumed | The shared baseline is Hermes with DeepSeek and memory on, as it ships. | Any baseline works. This one lets all three comparisons share the same trials. | RUN-02 |
| Assumed | Default values on the Settings sheet are starting points, not measured results. | Step, token and time limits should be adjusted after the first small run. | CFG-01 |
| Assumed | docker compose also starts a LiteLLM container, and the link points there unless you set another. | It keeps the one-command start working for a reviewer who has no proxy. | PLT-01 |
| Assumed | A person has to mark the 30 replies of judge calibration before the first real experiment. | They have to be real marks, or the check proves nothing. | GRD-06 |
| Assumed | Kappa is shown but does not decide whether a judge passes. | It swings widely on few marks. | GRD-06 |
| Assumed | Editing an accepted task makes a new version, and its changed parts are reviewed. | Otherwise it could change after approval without anyone noticing. | AUD-07 |
| Assumed | Each config gets one verdict over all chosen agents. The split by agent has none below 10 main tasks. | The sample set has eight tasks for each agent. | RUN-17 |
| Assumed | Chats and API calls never count as results. They spend from the project budget, up to a daily limit. | Nobody chose their questions fairly, so they prove nothing. | CHT-01 |
| Assumed | People sign in to chat, and apps need a key. | Otherwise anyone who finds the address could spend money. | CHT-03 |
| Assumed | The sample set has 32 tasks, 12 of them about memory. | With 6 memory tasks, simulation found a verdict in only 18% of runs. With 12 it was found nearly every time. | TSK-04 |
| Assumed | Reasoning is why an answer is right, written by the author for the judge. Answer is the reference solution, or an example reply that passes. | You named question, reasoning and answer as parts of the rubric. | VER-02 |
| Assumed | Saving a version needs one line on why. | Without it the trail says what changed, but not what it was for. | VER-01 |
| Assumed | Old runs cannot be compared on a question that changed. They can when only the scoring changed. | The agent saw a different question. A saved reply can always be marked again. | VER-04 |
| Assumed | A reviewer's earlier answer still counts where nothing changed. | A task is reviewed once, so only the changed parts come back. | AUD-10 |
| Assumed | Using the same tasks for many experiments shows as a limitation on the report. | After enough tries, one version looks good by luck. | REP-01 |
| Assumed | Harness workers are written in Python. The API and UI are TypeScript: NestJS and Vue 3. | The brief fixes the API and UI stack and allows Python for workers. Hermes is a Python project, so its adapter is simplest there. The two sides meet at the job queue and the adapter contract. | PLT-07 |
| Assumed | Cost is reduced by reusing work: saved replies are rescored instead of rerun, the presets share one baseline, and provider prompt caching is used where it exists. | Early stopping is left out, because it needs a rule fixed in advance. Running fewer tasks or trials is chosen in the sample size planner, and it widens the interval. The cost estimate explains caching, early stopping and sampling. | GRD-05 |
| Assumed | The sample tasks were written for this platform and are not published, so no model has seen them. | A task taken from a public source could be in a model's training data, and the platform cannot detect that. The known limits list contamination. | TSK-04 |
| Assumed | The judge comes from a model family that is not under test. | A judge can favour replies from its own family. Here the judge is Qwen, and the configs use DeepSeek and Mistral. If they overlap, the report lists it as a limitation. The known limits list judge bias. | GRD-04 |
| Checked | Hermes ships with memory on, loads it when a session starts, and has no separate read action. | Source: hermes-agent docs, features/memory, and its example config, read 25 Dec 2026. The trace must record the loaded memory as the read. | INS-02 |
| Checked | OpenCode's docs list no memory feature. It reads AGENTS.md and SKILL.md files. | Source: opencode.ai/docs page list, instructions and skills pages, read 25 Dec 2026. | HAR-04 |
| Checked | OpenCode keeps an agent-level temperature but does not yet send it to the model. | Source: opencode.ai/docs/agents, read 25 Dec 2026. Setting it on the call to the proxy avoids the problem. | CFG-05 |
| Checked | LiteLLM supports Mistral and DeepSeek, lists the models a key may use, and can report their prices and limits. | Source: docs.litellm.ai provider, model access, model management and cost tracking pages, read 25 Dec 2026. | MOD-05 |
| Checked | Many current models no longer let you set temperature. | Claude 4.7 and later and GPT-6 reject it, Gemini 4 ignores it, and DeepSeek ignores it while thinking. Sources are on the Model families sheet. So the default is each model's own. | CFG-07 |
