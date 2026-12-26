"""Runs one harness for one trial, inside the trial's container."""

from pathlib import Path

HOME = Path("/home/agent")
"""The harness home. With the workspace, the only places a trial can write."""

WORKSPACE = Path("/workspace")

SPEC_FILE = HOME / "trial-spec.json"
"""The trial spec, copied in before the container starts."""

OUTPUT_FILE = HOME / "trial-output.json"
"""The trial output, there when the container has ended."""
