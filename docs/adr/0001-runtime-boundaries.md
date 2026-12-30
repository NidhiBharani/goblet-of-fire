# One owner for run state

| Boundary | Responsibility |
| --- | --- |
| NestJS | Authorize requests, dispatch jobs, persist evidence and own the trial state machine. |
| Runner | Isolate the workspace and capture the event stream. Run an in-process adapter or a [language-independent executable](../wiki/process.md). |
| Grading service | Evaluate evidence and compute statistics without writing trial state. |

**Trade-off.** A second runtime costs an HTTP boundary. Keeping scheduling and database writes in one place makes retry ownership explicit. The [shared schema](../../packages/contracts/schema/contracts.schema.json) defines the types exchanged by the platform services.

The original design required Python adapters. Process protocol v1 removes that requirement for new harnesses. The runner and statistical service remain Python.
