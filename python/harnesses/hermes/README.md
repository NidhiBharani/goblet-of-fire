# Hermes Agent

The runner starts one unattended Hermes library process per session. It gives
Hermes the trial gateway address and token through standard input. The trial
home holds bundled skills and the two memory files. See the
[headless research](../../../docs/research/hermes-headless.md) for the release
sources, hooks and limits.

Run these from the repository root with Docker available. Both use the canned
model and run each release in its own image.

```sh
uv run --directory python pytest adapter_kit/tests/test_adapters.py --harness hermes
uv run --directory python pytest harnesses/hermes/tests/test_hermes.py --harness hermes
```

The kit uses `hermes-plant` to read and replace a workspace file,
`hermes-wait` to test cancellation and `hermes-crash` to end the real process.
The folder tests use `hermes-remember` for two successive memory changes and
`hermes-skill` for opening a bundled skill.

For a release change, update the versions in the manifest and capability entry.
Pin the corresponding tagged archive by SHA-256 in the Dockerfile. Verify the
library hooks and bundled skills against that tag, run both commands and include
the generated `kit-results.json` with the change.
