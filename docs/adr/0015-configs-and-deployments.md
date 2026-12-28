# Configs define behaviour and deployments control access

The old Agent tied task selection, profile selection and a shared live config together. A team should be able to test a refund policy, try a new version in Chat and keep the API on the previous version. We separate those decisions so that changing one does not silently change the others.

## Ownership

| Record          | What it owns                                                                                                                             |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Task set        | Its tasks, from the first draft. A published task set version fixes the task versions for an experiment.                                 |
| Config version  | The harness build, model and settings. The harness settings select one agent profile version or **No profile**.                          |
| Deployment      | A project, name, channel (Chat or API), selected config version, enabled state, calls per minute and daily spend limit.                  |
| Chat deployment | Access through the project's Chat permissions.                                                                                           |
| API deployment  | A stable endpoint and the keys that can use it. Each key retains its own permission to see reply details and its own revocation history. |

Chat and API deployments are two uses of the same deployment model. Each deployment selects a config version in its own project. A config version can have zero, one or many deployments. An experiment uses config versions directly. The Playground lets people try a config privately before deciding whether to deploy it.

## Consequences

- A task belongs to exactly one task set from its first draft. Copying it into a second set gives the copy its own identity, versions and reviews. Changes in one set cannot alter the other.
- The same task can test several profiles by comparing configs that differ only in their harness profile setting. Each trial records the actual config and task versions. No task or deployment supplies an implicit profile.
- A profile can serve compatible builds of the same harness. Choosing another harness requires an explicit choice of a compatible profile or **No profile**.
- Using a revised profile requires a new config version. Rotating an API key, enabling a deployment or adjusting a limit leaves the evaluated config unchanged.
- Switching a deployment records who selected which version and when. Restoring a previous version affects only that deployment. Each conversation retains the version it used.
- The API rejects per-request config selection. An application key can use only the config version selected by its deployment.
- Disabling a deployment immediately refuses new messages, including those in existing conversations. Requests already in progress can finish and history is preserved. Other deployments and experiments remain available. Project spending limits still apply.

## Earlier design

This replaces the standalone Agent in AGT-01, the caller's config override in CHT-03 and the simultaneous Chat and API switch in CHT-04. The plan in [ADR-0013](0013-the-plan-is-one-document.md) still locks the same tasks for every config. New plans no longer need an agent list. Existing trial evidence and publication history must remain readable with their original meaning.
