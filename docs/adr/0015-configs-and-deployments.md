# Configs define behaviour and deployments control access

[ADR-0016](0016-compose-configs.md) replaces the separate agent profile and the numbered config version. The task ownership and deployment decisions below still apply.

The old Agent tied task selection, profile selection and a shared live config together. A team should be able to test a refund policy, try a new version in Chat and keep the API on the previous version. We separate those decisions so that changing one does not silently change the others.

## Ownership

| Record          | What it owns                                                                                                                             |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Task set        | Its tasks, from the first draft. A published task set version fixes the task versions for an experiment.                                 |
| Config          | The model config version and harness config version used together.                                                                       |
| Deployment      | A project, name, channel (Chat or API), selected config, enabled state, calls per minute and daily spend limit.                           |
| Chat deployment | Access through the project's Chat permissions.                                                                                           |
| API deployment  | A stable endpoint and the keys that can use it. Each key retains its own permission to see reply details and its own revocation history. |

Chat and API deployments are two uses of the same deployment model. Each deployment selects a config in its own project. A config can have zero, one or many deployments. An experiment uses configs directly. The Playground lets people try a config privately before deciding whether to deploy it.

## Consequences

- A task belongs to exactly one task set from its first draft. Copying it into a second set gives the copy its own identity, versions and reviews. Changes in one set cannot alter the other.
- Each trial records the exact config and task version. The same task can test multiple harness configs with one model config.
- Rotating an API key, enabling a deployment or adjusting a limit leaves the evaluated config unchanged.
- Switching a deployment records who selected which config and when. Restoring a previous config affects only that deployment. Each conversation retains the config it used.
- The API rejects per-request config selection. An application key can use only the config selected by its deployment.
- Disabling a deployment immediately refuses new messages, including those in existing conversations. Requests already in progress can finish and history is preserved. Other deployments and experiments remain available. Project spending limits still apply.

## Earlier design

This replaces the standalone Agent in AGT-01, the caller's config override in CHT-03 and the simultaneous Chat and API switch in CHT-04. The plan in [ADR-0013](0013-the-plan-is-one-document.md) still locks the same tasks for every config. New plans no longer need an agent list. Preserve the original meaning of trial evidence and publication history within each installation. [ADR-0016](0016-compose-configs.md) records the fresh start for the config split.
