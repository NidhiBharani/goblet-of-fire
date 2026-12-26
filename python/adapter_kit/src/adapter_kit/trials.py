"""Runs trials in the real runner images, with the canned model in place of the model gateway."""

import json
import os
import subprocess
import tempfile
import threading
import time
from collections.abc import Callable, Generator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from adapter_kit.contract import ContractBreachError, Run
from contracts import HarnessManifest, Settings, StartingFile, TrialOutput, TrialSpec
from runner import OUTPUT_FILE, SPEC_FILE

REPO = Path(__file__).parents[4]
HARNESSES = REPO / "python" / "harnesses"
_KIT_SCRIPTS = REPO / "python" / "adapter_kit" / "scripts"

GRACE_SECONDS = 10
"""How long a cancelled run has to end. Docker's own default."""

_LONGEST_SECONDS = 120
"""No trial here is meant to take this long. One that does is killed."""

_KILLED = 137


@dataclass(frozen=True)
class Harness:
    """One harness folder."""

    manifest: HarnessManifest

    def script(self, name: str) -> str:
        """The marker for one of the harness's own canned-model scripts."""
        return marker(f"{self.manifest.name}-{name}")


def marker(script: str) -> str:
    return f"[canned-model: {script}]"


def read_manifests() -> dict[str, HarnessManifest]:
    manifests = [
        HarnessManifest.model_validate_json(file.read_text())
        for file in sorted(HARNESSES.glob("*/manifest.json"))
    ]
    return {manifest.name: manifest for manifest in manifests}


def docker(*args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(  # noqa: S603
        ["docker", *args],  # noqa: S607
        capture_output=True,
        text=True,
        env=_environment(),
    )
    if check and result.returncode != 0:
        raise RuntimeError(f"docker {' '.join(args)} failed:\n{result.stdout}{result.stderr}")
    return result


def _environment() -> dict[str, str]:
    # Compose wants the platform's required settings even to build. None of it reaches a container.
    unused = {"POSTGRES_PASSWORD": "unused", "ADMIN_EMAIL": "unused@shop.example"}
    return {**os.environ, "COMPOSE_DISABLE_ENV_FILE": "1", **unused}


class Trials:
    """The canned model and the runner images, for one test run. Nothing outlives `started`."""

    def __init__(self, name: str) -> None:
        self._name = name

    @classmethod
    @contextmanager
    def started(cls, harnesses: Sequence[HarnessManifest]) -> Generator[Trials]:
        # Runs on one machine at once never meet: each has its own images, network and containers.
        name = f"gof-kit-{uuid4().hex[:8]}"
        os.environ["IMAGE_TAG"] = name
        images = [f"{name}-canned-model", *(f"{manifest.image}:{name}" for manifest in harnesses)]
        tests = [_KIT_SCRIPTS, *HARNESSES.glob("*/tests/scripts")]
        folders = ["scripts", "harness-scripts", *(f"/{f.relative_to(REPO)}" for f in tests)]
        try:
            compose = ["compose", "--project-directory", str(REPO), "--project-name", name]
            docker(*compose, "build", "canned-model", *_services(compose, images[1:]))
            docker("network", "create", "--internal", name)
            docker(
                *("run", "--detach", "--name", name, "--network", name),
                *("--network-alias", "gateway"),
                *("--volume", f"{REPO / 'python'}:/python:ro"),
                *("--env", f"CANNED_MODEL_SCRIPTS={','.join(folders)}"),
                images[0],
            )
            _wait_until_healthy(name)
            yield cls(name)
        finally:
            docker("rm", "--force", "--volumes", name, check=False)
            docker("network", "rm", name, check=False)
            docker("image", "rm", *images, f"{name}-runner", check=False)

    def spec(self, question: str, starting_files: dict[str, str] | None = None) -> TrialSpec:
        files = (starting_files or {}).items()
        return TrialSpec(
            question=question,
            starting_files=[StartingFile(path=path, content=text) for path, text in files],
            settings=Settings(
                model="vendor/any-model:latest",
                temperature=0.2,
                thinking_effort="high",
                max_output_tokens=4096,
            ),
            step_budget=30,
            token_budget=200_000,
            time_limit_seconds=600,
            gateway_address=f"http://gateway:3000/sessions/{uuid4().hex}/v1",
            # Looks like a variable and a command, which a harness must not take it for.
            trial_token="!trial-$TOKEN",  # noqa: S106
        )

    def image(self, harness: HarnessManifest) -> str:
        return f"{harness.image}:{self._name}"

    def start(self, harness: HarnessManifest, *args: str) -> str:
        """Runs the image with these arguments, outside a trial, and returns what it printed."""
        return docker("run", "--rm", "--network", "none", self.image(harness), *args).stdout

    def run(
        self,
        harness: HarnessManifest,
        spec: TrialSpec,
        *,
        cancel_when: Callable[[str], bool] | None = None,
        limits: Sequence[str] = (),
    ) -> Run:
        """Runs one trial. `cancel_when` sees each line printed, and says when to stop the run."""
        container = f"{self._name}-{uuid4().hex[:8]}"
        docker(
            *("create", "--name", container, "--network", self._name),
            *("--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges"),
            *("--pids-limit", "256", "--memory", "2g", *limits),
            self.image(harness),
        )
        try:
            with tempfile.TemporaryDirectory() as folder:
                file = Path(folder) / "spec.json"
                file.write_text(spec.model_dump_json())
                docker("cp", str(file), f"{container}:{SPEC_FILE}")
            docker("start", container)
            lines = self._follow(container, cancel_when)
            code = int(docker("wait", container).stdout)
            # Nothing else kills the runner itself: it did not end in the time it had.
            ended = None if code == _KILLED else code
            log = docker("logs", container).stderr
            return Run(spec, lines, ended, self._output(container), log)
        finally:
            docker("rm", "--force", "--volumes", container)

    def _follow(self, container: str, cancel_when: Callable[[str], bool] | None) -> list[str]:
        """Reads the lines until the container ends, which it always does: see _LONGEST_SECONDS."""
        lines: list[str] = []
        too_long = threading.Timer(_LONGEST_SECONDS, docker, ["kill", container])
        too_long.start()
        with subprocess.Popen(  # noqa: S603
            ["docker", "logs", "--follow", container],  # noqa: S607
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        ) as logs:
            assert logs.stdout  # noqa: S101
            for line in logs.stdout:
                lines.append(line.removesuffix("\n"))
                if cancel_when and cancel_when(line):
                    cancel_when = None
                    # As the orchestrator does: a stop signal, and a kill when the grace is over.
                    docker("stop", "--time", str(GRACE_SECONDS), container)
        too_long.cancel()
        return lines

    def _output(self, container: str) -> TrialOutput | None:
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / "output.json"
            copied = docker("cp", f"{container}:{OUTPUT_FILE}", str(file), check=False)
            if copied.returncode != 0:
                return None
            return TrialOutput.model_validate_json(file.read_text())


def _services(compose: list[str], images: list[str]) -> list[str]:
    """The Compose services that build these images."""
    config = json.loads(docker(*compose, "config", "--format", "json").stdout)
    services = {service.get("image"): name for name, service in config["services"].items()}
    missing = [image for image in images if image not in services]
    if missing:
        raise ContractBreachError(f"compose.yaml has no service that builds {', '.join(missing)}")
    return [services[image] for image in images]


def _wait_until_healthy(container: str) -> None:
    ask = "if (!(await fetch('http://127.0.0.1:3000/health')).ok) process.exit(1)"
    deadline = time.monotonic() + 30
    while docker("exec", container, "node", "--eval", ask, check=False).returncode != 0:
        if time.monotonic() > deadline:
            raise RuntimeError(docker("logs", container).stdout)
        time.sleep(0.2)
