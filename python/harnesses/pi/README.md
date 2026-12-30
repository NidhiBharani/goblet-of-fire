# Pi

The [adapter](adapter.py) reads JSON events because Pi can exit successfully after a failed model call. [Headless integration](../../../docs/research/pi-headless.md) explains the event and session boundaries.

## Scripts

[Scripted replies](scripts) exercise real tools inside the trial container. [Folder tests](tests/test_pi.py) check event order, workspace isolation, cancellation and file limits. Keep resource-intensive fixtures inside bounded containers.

## Verify a release

Update [the manifest](manifest.json), [capabilities](capabilities.json) and the npm cutoff date in the [Dockerfile](Dockerfile). [Startup](check-runner) verifies the required tools and runs a ripgrep search as the trial user. From the repository root with Docker, run the kit and check [its results](kit-results.json).

```sh
uv run --directory python --frozen pytest --harness pi adapter_kit/tests/test_adapters.py harnesses/pi
```
