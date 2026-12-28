"""Runs trials in the real runner images, with the canned model in place of the model gateway."""

import os
import re
import subprocess
import tempfile
import threading
import time
from collections.abc import Callable, Generator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from adapter_kit.contract import Run
from contracts import (
    HarnessManifest,
    Settings,
    StartingFile,
    StepDecision,
    StepOutput,
    TaskStepEnded,
    TaskStepInput,
    TraceEvent,
    TrialMemory,
    TrialOutput,
    TrialSkills,
    TrialSpec,
)
from runner import HOME, OUTPUT_FILE, SPEC_FILE

REPO = Path(__file__).parents[4]
HARNESSES = REPO / "python" / "harnesses"
_KIT_SCRIPTS = REPO / "python" / "adapter_kit" / "scripts"
_BUILD_IMAGES = REPO / "python" / "runner" / "build-images"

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


def builds(manifest: HarnessManifest) -> list[HarnessManifest]:
    """Each release uses the same folder, but a separate image."""
    versions = [manifest.version, *(v.root for v in manifest.other_versions)]
    return [manifest.model_copy(update={"version": version}) for version in versions]


def _image(build: HarnessManifest, tag: str) -> str:
    version = re.sub(r"[^a-z0-9.]", "-", build.version)
    return f"{build.image}-{version}:{tag}"


def marker(script: str) -> str:
    return f"[canned-model: {script}]"


def read_manifests() -> dict[str, HarnessManifest]:
    manifests = [
        HarnessManifest.model_validate_json(file.read_text())
        for file in sorted(HARNESSES.glob("*/manifest.json"))
    ]
    return {manifest.name: manifest for manifest in manifests}


def docker(*args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    return _run("docker", *args, check=check)


def _run(*command: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(  # noqa: S603
        command, capture_output=True, text=True, env=_environment()
    )
    if check and result.returncode != 0:
        raise RuntimeError(f"{' '.join(command)} failed:\n{result.stdout}{result.stderr}")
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
        images = [f"{name}-canned-model", *(f"{manifest.image}:{name}" for manifest in harnesses)]
        images.extend(_image(b, name) for m in harnesses for b in builds(m))
        tests = [_KIT_SCRIPTS, *HARNESSES.glob("*/tests/scripts")]
        folders = ["scripts", "harness-scripts", *(f"/{f.relative_to(REPO)}" for f in tests)]
        try:
            compose = ["compose", "--project-directory", str(REPO), "--project-name", name]
            docker(*compose, "build", "canned-model")
            _run(str(_BUILD_IMAGES), name, *(manifest.name for manifest in harnesses))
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
            docker("image", "rm", *images, check=False)

    def spec(self, question: str, starting_files: dict[str, str] | None = None) -> TrialSpec:
        files = (starting_files or {}).items()
        return TrialSpec(
            instructions="",
            memory=TrialMemory(on=False, files=[]),
            skills=TrialSkills(mode="own_and_profile", profile=[]),
            tools=None,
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
        return _image(harness, self._name)

    def start(self, harness: HarnessManifest, *args: str) -> str:
        """Runs the image with these arguments, outside a trial, and returns what it printed."""
        return docker("run", "--rm", "--network", "none", self.image(harness), *args).stdout

    def chat(self, harness: HarnessManifest, messages: Sequence[TrialSpec]) -> list[Run]:
        """Sends the messages to one container. Each run has the lines of its own reply."""
        container = f"{self._name}-{uuid4().hex[:8]}"
        docker(
            "run",
            "--detach",
            "--name",
            container,
            "--network",
            self._name,
            "--env",
            "CHAT=1",
            "--read-only",
            self.image(harness),
        )
        replies: list[Run] = []
        seen = 0
        try:
            for number, spec in enumerate(messages, 1):
                with tempfile.TemporaryDirectory() as folder:
                    file = Path(folder) / "spec.json"
                    file.write_text(spec.model_dump_json())
                    docker("cp", str(file), f"{container}:{SPEC_FILE}")
                deadline = time.monotonic() + _LONGEST_SECONDS
                while docker("logs", container).stdout.count('"type":"session_ended"') < number:
                    if time.monotonic() > deadline:
                        raise RuntimeError("No chat reply")
                    time.sleep(0.2)
                answer = self._output(container)
                if not answer:
                    raise RuntimeError("No output")
                log = docker("logs", container)
                lines = log.stdout.splitlines()
                replies.append(Run(spec, lines[seen:], None, answer, log.stderr))
                seen = len(lines)
            return replies
        finally:
            docker("rm", "--force", "--volumes", container)

    def run(
        self,
        harness: HarnessManifest,
        spec: TrialSpec,
        *,
        cancel_when: Callable[[str], bool] | None = None,
        limits: Sequence[str] = (),
        following: Sequence[TaskStepInput] = (),
    ) -> Run:
        """Runs one trial. `cancel_when` sees each line printed, and says when to stop the run."""
        container = f"{self._name}-{uuid4().hex[:8]}"
        docker(
            *("create", "--name", container, "--network", self._name),
            *("--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges"),
            *("--pids-limit", "256", "--memory", "2g", *limits),
            self.image(harness),
        )
        if following and not spec.task_step:
            spec = spec.model_copy(
                update={"task_step": TaskStepInput(position=1, session=1, prompt=spec.question)}
            )
        saved: list[StepOutput] = []

        def decide(line: str) -> None:
            if not spec.task_step:
                return
            event = TraceEvent.model_validate_json(line).root
            if not isinstance(event, TaskStepEnded) or event.reason != "finished":
                return
            answer = self._output(container)
            if not answer or not answer.steps:
                raise RuntimeError("No TaskStep evidence")
            saved.extend(answer.steps)
            position = event.position
            decision = StepDecision(
                position=position,
                following=following[position - 1] if position <= len(following) else None,
            )
            with tempfile.TemporaryDirectory() as folder:
                file = Path(folder) / f"decision-{position}.json"
                file.write_text(decision.model_dump_json())
                docker("cp", str(file), f"{container}:{HOME / file.name}")

        try:
            with tempfile.TemporaryDirectory() as folder:
                file = Path(folder) / "spec.json"
                file.write_text(spec.model_dump_json())
                docker("cp", str(file), f"{container}:{SPEC_FILE}")
            docker("start", container)
            lines = self._follow(container, cancel_when, decide)
            code = int(docker("wait", container).stdout)
            # Nothing else kills the runner itself: it did not end in the time it had.
            ended = None if code == _KILLED else code
            log = docker("logs", container).stderr
            output = self._output(container)
            if output and saved:
                output.steps = [*saved, *(s for s in output.steps if s.position > len(saved))]
            return Run(spec, lines, ended, output, log)
        finally:
            docker("rm", "--force", "--volumes", container)

    def _follow(
        self,
        container: str,
        cancel_when: Callable[[str], bool] | None,
        decide: Callable[[str], None],
    ) -> list[str]:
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
                decide(line)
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


def _wait_until_healthy(container: str) -> None:
    # The image says how to ask it.
    state = ("inspect", "--format", "{{.State.Health.Status}}", container)
    deadline = time.monotonic() + 30
    while docker(*state).stdout.strip() != "healthy":
        if time.monotonic() > deadline:
            raise RuntimeError(docker("logs", container).stdout)
        time.sleep(0.2)
