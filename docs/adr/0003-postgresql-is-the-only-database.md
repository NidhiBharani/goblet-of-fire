# PostgreSQL is the only database

Relational data, versioned snapshots and traces all live in PostgreSQL, with traces as rows of JSON (ADR-0009). Version rows are insert-only and carry a content hash, so a past result can always be tied to exactly what it ran with. A second store (object storage, a document or vector database) would add a service to docker compose and a second place where a run's evidence could go missing, for a scale this product does not reach on one machine. Redis holds only the queue and live progress, and can be emptied without losing a result.
