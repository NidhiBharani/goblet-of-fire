# Test the real harness with scripted replies

The [kit](../../python/adapter_kit/tests/test_adapters.py) runs the actual program in its release image. Replace the upstream model with the canned service so failures exercise the harness’s own tools, session state and cancellation.

| Test | Evidence |
| --- | --- |
| [Protocol probe](../examples/stdio) | An executable can describe itself and produce a valid event stream. |
| [Adapter kit](../wiki/extend.md#verify-and-install) | A specific installed release passes the required behavior checks. |
| Matched live experiment | The measured result for that model, harness, workload and budget. |

A successful transport probe cannot qualify a build for evaluation.
