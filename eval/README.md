[Wiki](../docs/README.md) / **Evaluation**

# Evaluation

| Change | Where | Check from the repo root |
| --- | --- | --- |
| Add an agent program | [Harnesses](harnesses) · [Process contract](../docs/wiki/process.md) | `pnpm test:part harness-<name>` |
| Change trial execution or trace events | [Runner](runner/src/runner) · [Adapter kit](adapter_kit) | `pnpm test:part harness-kit` |
| Change a grader or comparison | [Grading](grading/src/grading) · [Statistical method](../docs/wiki/methods.md) | `pnpm test:part eval` |
| Change the wire format | [Shared schema](../packages/contracts/schema/contracts.schema.json) → [Generated bindings](contracts/src/contracts) | `pnpm contracts:generate` then `pnpm contracts:check` |

Harnesses can use any language. The runner owns the workspace and session boundaries. The grading service scores saved evidence independently.
