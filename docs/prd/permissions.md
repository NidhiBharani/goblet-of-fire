# Permissions

Exported from Agent-Evals-PRD.xlsx. The workbook is the source; do not edit here.

| Permissions |  |  |  |  |  |  |  |  |
|---|---|---|---|---|---|---|---|---|
| Yes = allowed. Own = only what they created. Not own = only what they did not write. Blank = refused. |  |  |  |  |  |  |  |  |
| Area | Permission | What it allows | Applies | Admin | Engineer | Author | Reviewer | Decision maker |
| People | user.manage | Invite and deactivate people, approve or decline sign-ups, give and remove roles | Everywhere | Yes |  |  |  |  |
| People | user.view | See who is in the project and their roles | Their projects | Yes | Yes | Yes | Yes | Yes |
| People | role.edit | Create custom roles | Everywhere | Yes |  |  |  |  |
| People | signup.configure | Choose how sign-up works and the account limits | Everywhere | Yes |  |  |  |  |
| People | email.configure | Set the mail server and send a test | Everywhere | Yes |  |  |  |  |
| People | email.send | Email a report, trial or review request from the platform | Their projects | Yes | Yes | Yes | Yes | Yes |
| People | activity.view | See the activity log | Everywhere | Yes |  |  |  |  |
| Platform | status.view | See the setup checklist and whether each part is running | Everywhere | Yes |  |  |  |  |
| Platform | proxy.configure | Set and test the LiteLLM link | Everywhere | Yes |  |  |  |  |
| Platform | model.manage | Discover, register, approve, edit and disable models | Everywhere | Yes |  |  |  |  |
| Platform | model.assign | Choose and calibrate the judge, the AI reviewer and the default model | Everywhere | Yes |  |  |  |  |
| Platform | model.view | See models, their limits and prices | Everywhere | Yes | Yes | Yes |  |  |
| Platform | adapter.manage | Set up adapters, add harness versions, edit the capability map | Everywhere | Yes |  |  |  |  |
| Platform | adapter.view | See adapters, their versions and what they support | Everywhere | Yes | Yes |  |  |  |
| Platform | limits.configure | Set the starting container size, the outer limits for experiments and the outside addresses that may be used | Everywhere | Yes |  |  |  |  |
| Project | project.manage | Create, change and archive projects, set their defaults | Everywhere | Yes |  |  |  |  |
| Project | project.view | Open a project | Their projects | Yes | Yes | Yes | Yes | Yes |
| Project | budget.manage | Set a project's budget | Everywhere | Yes |  |  |  |  |
| Project | policy.edit | Set the review new tasks start with, and what an unfinished review does | Everywhere | Yes |  |  |  |  |
| Building | profile.edit | Create and change behaviour profiles, skills and seed memory | Their projects | Yes | Yes |  |  |  |
| Building | agent.edit | Create and change agents | Their projects | Yes | Yes |  |  |  |
| Building | agent.view | See agents and which config is live for each | Their projects | Yes | Yes | Yes |  | Yes |
| Building | config.edit | Create and change configs | Their projects | Yes | Yes |  |  |  |
| Building | config.view | See profiles, configs and their versions | Their projects | Yes | Yes | Yes |  | Yes |
| Building | task.edit | Import, create and change tasks | Their projects | Yes |  | Yes |  |  |
| Building | task.publish | Publish a new version of a task set | Their projects | Yes |  | Yes |  |  |
| Building | task.view | See tasks and task sets, without the answers | Their projects | Yes | Yes | Yes | Yes | Yes |
| Building | answer.view | See reference solutions, hidden tests and rubric examples | Their projects | Yes |  | Yes | Yes |  |
| Building | rubric.edit | Write a rubric and test it on a few replies | Their projects | Yes |  | Yes |  |  |
| Building | review.assign | Choose or change who reviews a task | Their projects | Yes |  | Own |  |  |
| Building | task.review | Review a task, and accept it or send it back | Their projects | Not own |  |  | Not own |  |
| Building | rubric.view | See rubrics and how each task was reviewed | Their projects | Yes | Yes | Yes | Yes | Yes |
| Running | experiment.run | Set up, tune and start experiments | Their projects | Yes | Yes |  |  |  |
| Running | experiment.control | Pause, resume, cancel, raise the spending cap and change concurrent trials | Their projects | Yes | Own |  |  |  |
| Running | experiment.view | See experiments, verdicts, trials, reports and spend | Their projects | Yes | Yes | Yes |  | Yes |
| Running | score.regrade | Rescore saved replies | Their projects | Yes | Own |  |  |  |
| Running | trial.label | Correct a failure category | Their projects | Yes | Yes |  |  |  |
| Results | report.edit | Write the hypothesis, notes and conclusion | Their projects | Yes | Own |  |  |  |
| Results | report.decide | Record the decision on a report | Their projects | Yes |  |  |  | Yes |
| Results | result.export | Download results as JSON or CSV | Their projects | Yes | Yes |  |  | Yes |
| Chat and API | chat.use | Chat with any config | Their projects | Yes | Yes | Yes | Yes | Yes |
| Chat and API | chat.details | See how a reply was made: steps, memory, tools and cost | Their projects | Yes | Yes |  |  | Yes |
| Chat and API | config.live | Make a config live for an agent, or restore an earlier one | Their projects | Yes | Yes |  |  | Yes |
| Chat and API | api.manage | Create and revoke API keys and set their limits | Their projects | Yes | Yes |  |  |  |
| Removing | item.archive | Archive or restore agents, profiles, configs, tasks, rubrics and experiments | Their projects | Yes | Own | Own |  |  |
| Removing | item.delete | Delete for good something no result depends on | Everywhere | Yes |  |  |  |  |
| Additional rules |  |  |  |  |  |  |  |  |
| Rule |  | Meaning | Feature |  |  |  |  |  |
| Refused unless listed |  | An action with no permission on this sheet is refused for everyone. | ACC-04 |  |  |  |  |  |
| Roles add up |  | Someone with several roles can do what any of them allows. The rules below still win. | ACC-04 |  |  |  |  |  |
| Roles are given per project |  | Except Admin, which covers the whole platform. A new project starts with no one but admins. | ACC-04 |  |  |  |  |  |
| Own means you created it |  | If its creator is deactivated, an admin can hand it to someone else. | ACC-04 |  |  |  |  |  |
| Nobody reviews their own task |  | Anyone who edited any part of that version counts as its author, admins and custom roles included. | AUD-06 |  |  |  |  |  |
| With only one account |  | A person's review needs someone else. AI only and no review still work. | AUD-04 |  |  |  |  |  |
| A new sign-up has no access |  | They see the access pending page until an admin gives them a role. Invited people skip this step. | ACC-04 |  |  |  |  |  |
| Answers are kept from the agent and its engineer |  | A container gets only the prompt and starting files. Without answer.view, a failed check shows its message, not the solution. | RUN-04 |  |  |  |  |  |
| There is always an admin |  | The last admin cannot be deactivated or lose the role. | ACC-04 |  |  |  |  |  |
| A link never widens access |  | Opening an emailed link needs sign-in and the same permission as finding the page by hand. | ACC-06 |  |  |  |  |  |
| Secrets are write-only |  | The LiteLLM key, mail password and API keys are never shown again after saving. | MOD-01 |  |  |  |  |  |
| Used things cannot be deleted |  | Anything a result depends on can only be archived. | PLT-10 |  |  |  |  |  |
| The trail follows your access |  | You see the versions of whatever you may already see. Old answers and hidden tests still need answer.view. | VER-01 |  |  |  |  |  |
| Going back is an edit |  | Starting from an old version needs the same permission as changing the thing itself. | VER-05 |  |  |  |  |  |
| Tuning stays inside the limits |  | Anyone who can run an experiment can tune all of it, up to the limits an admin set. It never changes a default or another experiment. | RUN-16 |  |  |  |  |  |
| A config's name is not a secret |  | Anyone who can chat sees its harness, model and settings. Only the steps, memory, tools and cost need chat.details. | CHT-02 |  |  |  |  |  |
| Making a config live is separate from deciding |  | They are two permissions. | CHT-04 |  |  |  |  |  |
