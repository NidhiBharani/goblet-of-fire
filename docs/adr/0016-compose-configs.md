# Compose each config from two independently versioned choices

To compare three model setups on two harness setups, a team should be able to maintain five reusable choices and run all six combinations. Selecting a model config version and a harness config version from the same project defines the config automatically. Experiments and deployments retain the exact pair without asking anyone to name or version a third object.

## Ownership

- A model config version pins a model entry version and its per-call settings, including the maximum output tokens for one call. Pinning the registry record cannot freeze the model behind a proxy alias. Flag a change in the underlying model.
- A harness config version pins one installed build and owns the instruction text, tools, skills, memory mode, seed memory and step and token budgets across calls. The harness editor lets people reuse specific versions of skills and seed memory. A build upgrade creates a new harness config version.
- Both kinds of config have names and independent version histories in a project. Teams can copy them between projects. The platform still manages the model catalog and installed harness builds.

## Considered options

[ADR-0015](0015-configs-and-deployments.md) originally put all settings in one versioned config and let several builds share an agent profile. That made changing the model alone require another combined version, while a profile alone could never reproduce the harness settings. Moving its instructions and resource choices into the harness config makes the complete setup reusable.

Giving instructions their own library would add a separate name and version to manage whenever someone wants to change a prompt. Instructions belong directly to the harness config. Skills and seed memory can still be shared from within the harness editor. The ability to vary a setting in an experiment does not require a new module.

## Experiment settings

A matrix starts with saved model and harness config versions. An experiment can vary settings on either side without changing the originals. For example, the same harness and model can run with no skills, skill A, skill B or both. Each selection retains its source versions and the exact settings used after overrides.

Check compatibility and preview cost for each distinct combination before running. Within an experiment, explain which selections are equivalent and run each distinct setup once on the same tasks with all planned repetitions. For example, two skill selections with skills disabled share one run. Enabling a selected skill changes the setup and needs a separate run.

Running an experiment with existing project resources requires viewing and running permissions. Variations belong only to that experiment until explicitly saved. Even a hundred variations create no library entries. An editor can save the exact evaluated model settings, harness settings or both as reusable versions.

## Consequences

- A plan can compare combinations against the overall baseline and against one another along a chosen dimension. The comparison list and the list of runs are separate. Per-task results retain all dimensions of a combination.
- A deployment can switch either side independently and restore a previous pair from its own history. The endpoint, keys and limits stay with the deployment. If a required version is unavailable, block new executions, explain why and offer an explicit upgrade. Never substitute another version silently.
- Publishing a newer version of either component leaves the pair used by an existing experiment or deployment unchanged. The task set and independent Chat and API deployments keep their responsibilities from ADR-0015.

## Fresh start

The owner chose to recreate old data as needed. Start with a fresh dataset and omit conversion of old configs, profiles, evidence and links. An old profile may have no recorded build, and a single old config may have used different model entry versions over time. Guessing those choices would give the new pair a false history. The evidence and rollback guarantees apply to records created under the new design.
