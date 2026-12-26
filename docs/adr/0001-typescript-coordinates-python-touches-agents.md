# TypeScript coordinates, Python touches agents and computes scores

The brief fixes NestJS and Vue and allows Python for harness work. We split by one rule: TypeScript owns all state and coordination (API, queue, database writes), and Python owns anything that runs a harness or computes a score (adapters, checks, judge, statistics). Hermes is a Python project and the statistics need NumPy and SciPy, so each side stays in the language where its work is simplest. The two sides meet only at contracts generated from one JSON Schema source: the trial spec, the trace event stream and the internal grading HTTP calls.

## Considered Options

- Python workers that own the queue as well: two languages would then both write run state.
- TypeScript adapters that shell out to each harness: the Hermes library and the statistics would have to be reached through a second process anyway.
