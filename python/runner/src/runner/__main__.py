"""`python -m runner NAME` runs the trial whose spec was copied in, with the harness of that name.
With `--capabilities` it prints which settings the harness supports, and runs nothing."""

import argparse
import dataclasses
import json
import sys

from contracts import TrialSpec
from runner import HOME, OUTPUT_FILE, SPEC_FILE, WORKSPACE
from runner.harnesses import find_harness
from runner.trial import Trial


def main() -> int:
    arguments = argparse.ArgumentParser(prog="runner")
    arguments.add_argument("harness", help="the name in the harness's manifest")
    arguments.add_argument("--capabilities", action="store_true")
    asked = arguments.parse_args()

    manifest, adapter = find_harness(asked.harness)
    if asked.capabilities:
        settings = adapter.capabilities().items()
        print(json.dumps({name: dataclasses.asdict(setting) for name, setting in settings}))
        return 0

    spec = TrialSpec.model_validate_json(SPEC_FILE.read_bytes())
    # The agent works in this home. It has no use for its own budgets.
    SPEC_FILE.unlink()
    trial = Trial(manifest, adapter, spec)
    trial.cancel_on_stop_signal()
    return trial.run(HOME, WORKSPACE, OUTPUT_FILE)


sys.exit(main())
