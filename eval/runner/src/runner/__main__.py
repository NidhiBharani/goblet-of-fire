"""`python -m runner` runs the trial whose spec was copied in, with the harness in this image.
With `--capabilities` it prints which settings the harness supports, and runs nothing."""

import argparse
import dataclasses
import json
import os
import sys
import time

from contracts import TrialSpec
from runner import HOME, OUTPUT_FILE, SPEC_FILE, WORKSPACE
from runner.harnesses import find_harness
from runner.process import own_children
from runner.trial import Trial, reset_session


def main() -> int:
    arguments = argparse.ArgumentParser(prog="runner")
    arguments.add_argument("--capabilities", action="store_true")
    asked = arguments.parse_args()

    own_children()
    manifest, make_adapter = find_harness()
    if asked.capabilities:
        settings = make_adapter().capabilities().items()
        print(json.dumps({name: dataclasses.asdict(setting) for name, setting in settings}))
        return 0

    if os.getenv("CHAT"):
        spec = wait_for_message()
    else:
        spec = TrialSpec.model_validate_json(SPEC_FILE.read_bytes())
        SPEC_FILE.unlink()
    while True:
        trial = Trial(manifest, make_adapter, spec)
        trial.cancel_on_stop_signal()
        code = trial.run(HOME, WORKSPACE, OUTPUT_FILE)
        if not spec.chat_turn or code:
            return code
        # A reply has its own gateway token and budgets. Docker copies the next
        # spec into the same home. Never act on a partially copied document.
        following = wait_for_message()
        following.memory = spec.memory
        spec = following
        if spec.chat_turn == 1:
            reset_session(HOME, WORKSPACE)


def wait_for_message() -> TrialSpec:
    while True:
        try:
            spec = TrialSpec.model_validate_json(SPEC_FILE.read_bytes())
        except FileNotFoundError, ValueError:
            time.sleep(0.1)
            continue
        SPEC_FILE.unlink()
        return spec


sys.exit(main())
