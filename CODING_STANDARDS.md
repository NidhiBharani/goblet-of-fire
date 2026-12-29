# Coding standards

Tooling enforces formatting, lint and types. These are the rules it cannot.

## Language

- Name things with the terms in `GLOSSARY.md`. Never use a word it lists under Avoid.
- A decision in `docs/adr/` stands. Code that contradicts one needs a new ADR in the same change.

## Design

- Build deep modules: a small interface with a lot behind it. If deleting a module would remove no complexity, it should not exist.
- Add a seam only where something really varies across it. Two adapters make a seam; one is a guess.
- Accept dependencies, do not create them inside the module.
- TypeScript never runs a harness or computes a score. Python never writes run state. They meet only at the contracts in `packages/contracts`.
- Contract types are generated from the JSON Schema source. Never hand-write a copy.

## Data

- Version rows are insert-only. A change makes a new row; nothing saved is edited.
- A result always points to the exact versions it ran with.
- A Not scored trial is never counted in a pass rate.
- Repeated trials are never treated as extra tasks.

## Tests

- Test-first, one behaviour at a time, only at the seams listed in `docs/agents/workflow.md`.
- Test through the public interface. Do not mock internal collaborators or read the database to check a result the interface can show.
- Expected values come from an independent source: a literal, a worked example or the spec. Statistics tests match a hand calculation.
- Tests never call a real model. Use the canned model.
- Tests never replace a harness with a stand-in. Run the real harness against the canned model (ADR-0008).

## Security

- No secret in code, tests, logs, traces or issues. Configuration comes from the environment.
- A trial container reaches only what its network policy allows, and never another trial container (ADR-0007). Only the orchestrator starts containers.
- Every API route checks a permission from `docs/prd/permissions.md`. The default is refusal.

## UI

- For light mode follow the storyboard in `docs/design/storyboard/`: light working area, white cards with a 1px border, dark sidebar, Geist and Geist Mono, indigo accent `#5146E5`.
- Flat colour only. No gradients, no shadows, no hero or landing elements. The theme follows the system by default. Account offers light and dark overrides for this browser.
- Titles are professional nouns: no sentences, no questions, no "you".
- State is never shown by colour alone.
- Build screens from the parts, tokens and rules in `apps/web/README.md`. A screen writes no colour of its own and copies no part. A missing part is added there first.

## TypeScript

- `strict` on. No `any`, no non-null `!`, no `as` casts except at a validated boundary.
- Validate everything that crosses a process boundary.

## Python

- Typed, checked with pyright in strict mode, formatted and linted with ruff.
- Pydantic models at every boundary.
