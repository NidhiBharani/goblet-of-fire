# The database holds the run order, and the queue is only the hand-off

Locking a plan writes every trial of the experiment to PostgreSQL at once, each with its place in the run order and the state `planned`. Nothing goes on the BullMQ queue then. A dispatcher in the orchestrator reads from the database what waits, what is going and how many places there are, and puts a trial on the queue only when it has a place to run in. So the queue holds only the trials that are going or start next, and PostgreSQL alone says in which order trials start and which have finished.

The run order goes in rounds. A round holds one trial of every config for the same task and trial number, in a random order, and the rounds are in a random order too. Both come from the seed that is stored with the lock, so the plan and the seed give the order again.

## Considered Options

- Put every trial on the queue when the plan is locked, in the run order: less code, but the order, a pause, a spending cap, turns between experiments and a rate limit would then each mean taking jobs out of Redis or moving them. What is in Redis and what is in PostgreSQL could disagree, and losing Redis would lose the order.
- A queue in PostgreSQL and no BullMQ: one store, but the queue already gives a trial out again when an orchestrator dies, and trials started from a task's page use it.

## Consequences

The API starts an experiment without Redis. The dispatcher looks once a second and whenever a trial is over, so a trial can wait up to a second longer than it has to when nobody else is going.

A trial is put on the queue first and marked `queued` after. When the orchestrator dies in between, it is handed over again. Its id is the job's, so it is never on the queue twice.

Whose turn it is among the running experiments is in PostgreSQL too: each experiment has the time it last got a place. Which models are rate limited is not. The dispatcher asks the model gateway, which forgets it when it starts again; the next call then meets the limit anew.

There is one orchestrator. Two would each count the free places for themselves and together give out too many.

A trial that is started from a task's page belongs to no run and goes on the queue at once. It takes a place like any other.
