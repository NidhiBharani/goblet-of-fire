# Library usage can look up a version inside saved settings

[ADR-0009](0009-evidence-of-an-attempt-is-json-not-jsonb.md) and [ADR-0013](0013-the-plan-is-one-document.md) normally require a column for each searchable value. We allow a narrow exception for checking whether one project library version is in use.

- A skill or seed memory can appear in the settings of a harness config version or in the effective settings of a private snapshot.
- A selected matrix cell can refer to a version even before lock, or share a run with another cell whose source version differs. Count the selected cell's resolved pins in either case.

The usage and archive checks may test membership directly in those JSONB documents after restricting the query to the project. Check ownership and viewing permissions separately. The API validates every requested pin against the project before it saves a matrix.

## Alternatives and consequences

A separate membership table would duplicate references whenever a draft is applied, copied or repeated. Missing a write could incorrectly allow an archive. Direct membership checks keep one authoritative record but can scan several documents for large projects. If these lookups become frequent or costly, measure them and revisit indexing or a transactionally maintained table.

This exception covers library membership only. Run and trial joins, general experiment filters and reporting still use dedicated columns.
