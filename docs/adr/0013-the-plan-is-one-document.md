# The plan of an experiment is one document

An experiment's plan has many parts: the baseline, the compared configs, the agents, the tasks with their main flag, the trials per task, the hypothesis, the presets, the settings, and in later tickets prices. It is stored as one JSONB document on the experiment, checked by one schema (`planSchema` in `apps/api/src/experiments/plan.ts`) on the way in and on the way out. A draft is saved whole, so it is never half changed. A copy or a repeat of an experiment is a copy of this document.

What experiments are searched, filtered or joined on gets a column of its own, for the reason ADR-0009 gives: now the state, the owner, the name and the variable, and later the spend, the verdict, the lock time and the experiment it was copied or repeated from.

## Considered Options

- A table for each part (configs, agents, tasks of an experiment): the database would hold the references, but each save, copy and lock would touch every table, and each new setting would need a migration.

## Consequences

The database does not check the ids inside the document. The API does when a plan is saved: each must be of the experiment's own project. The versions it names are never changed or removed. A part added later needs a default in the schema, or drafts saved before it can no longer be read. Only locking turns the document into rows: runs and trials.

There is one list of tasks and one pair of trial counts in the document, so no plan can give a config other tasks or another number of trials than the rest.

The document holds the value of every setting, also one that has its default, not only those that differ. So a default that changes later changes no saved or locked plan. Where a value comes from is not stored: a value equal to that of the level above has that level's source, and any other is the experiment's own.

The execution settings in the document are what an experiment runs under. Locking copies all but the concurrent trials to every trial as its terms, so nothing that changes later reaches them. Only the spending cap and concurrent trials can change after locking. The dispatcher reads concurrent trials from the plan each time it fills places.
