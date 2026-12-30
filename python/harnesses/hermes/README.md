# Hermes Agent

[Hermes](../../../docs/research/hermes-headless.md) runs in a child process per session. The [session hooks](session.py) capture tool results before display truncation and track changes to `MEMORY.md` and `USER.md`. A listed skill counts as used only after a successful `skill_view`.

## Verify a release

Update [the manifest](manifest.json), [capabilities](capabilities.json) and the tagged archive checksum in the [Dockerfile](Dockerfile). Verify the install stamp and streaming hook against each pinned release.

From the repository root with Docker, run the canned [memory and skill tests](tests/test_hermes.py) and adapter kit. Check [kit results](kit-results.json) for each build.

```sh
uv run --directory python --frozen pytest --harness hermes adapter_kit/tests/test_adapters.py harnesses/hermes
```
