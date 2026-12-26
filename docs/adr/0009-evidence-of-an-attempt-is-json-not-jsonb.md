# Trace events and attempt output are stored as JSON, not JSONB

A trace event and an attempt's output hold whatever a tool printed or a trial left in a file, and that may include a NUL character. PostgreSQL's JSONB refuses a NUL (`\u0000`), so one such character would lose the event or the output. These two columns are therefore of type JSON, which keeps the text as it was written. They stay in PostgreSQL (ADR-0003). Every other JSON column (settings, starting files, checks, check results) stays JSONB. ADR-0010 changes this for check results.

## Considered Options

- JSONB for traces: the first plan, dropped because it cannot store every trace.
- JSONB with the NUL removed or replaced: the stored evidence would then differ from what the trial produced.

## Consequences

JSON has no containment operators, equality or GIN index, and taking a value that holds a NUL out as text inside SQL fails. So traces and outputs are read whole, by attempt, and parsed in the API. A value that has to be searched or filtered on gets its own column.
