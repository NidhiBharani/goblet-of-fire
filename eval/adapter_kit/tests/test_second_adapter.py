"""HAR-05: a harness is added as one folder, with no edit to any file outside it."""

import json
import shutil
import signal
import subprocess
import sys
from collections.abc import Iterator
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

import pytest

from adapter_kit import Harness, docker, read_manifests
from adapter_kit.trials import HARNESSES, REPO

_PREFIX = "second-adapter-"


@pytest.fixture
def second() -> Iterator[Harness]:
    """A copy of a real harness under a new name, for as long as the test takes."""
    first = next(m for m in read_manifests().values() if m.other_versions)
    # Runs on one machine at once never meet: each has its own name, and so its own image.
    name = f"{_PREFIX}{uuid4().hex[:8]}"
    manifest = first.model_copy(
        update={"name": name, "default": False, "image": f"goblet-runner-{name}"}
    )
    folder = HARNESSES / name
    try:
        shutil.copytree(HARNESSES / first.name, folder)
        (folder / "manifest.json").write_text(json.dumps(manifest.model_dump()))
        (folder / "kit-results.json").unlink(missing_ok=True)
        entry = folder / "capabilities.json"
        entry.write_text(json.dumps({**json.loads(entry.read_text()), "name": name}))
        for script in list(folder.rglob(f"{first.name}-*.json")):
            script.rename(script.with_name(name + script.name.removeprefix(first.name)))
        yield Harness(manifest)
    finally:
        shutil.rmtree(folder, ignore_errors=True)
        # The kit removes these itself, unless it broke.
        for image in images_of(manifest.image):
            docker("rm", "--force", "--volumes", *containers_of(image), check=False)
            docker("image", "rm", "--force", image, check=False)


def test_a_harness_is_one_folder_and_no_other_edit(second: Harness) -> None:
    folder = HARNESSES / second.manifest.name
    before = files_outside(folder)
    assert len(before) > 50

    code, printed = run_kit(second.manifest.name)

    assert code == 0, printed
    results = json.loads((folder / "kit-results.json").read_text())
    for version in [second.manifest.version, *(v.root for v in second.manifest.other_versions)]:
        assert f"test_finishes_with_its_answer[{second.manifest.name}-{version}] PASSED" in printed
        assert results[version]["passed"] == results[version]["total"] > 0
        assert results[version]["failures"] == []
    after = files_outside(folder)
    assert {file for file in before | after if before.get(file) != after.get(file)} == set()
    assert images_of(second.manifest.image) == []


def files_outside(folder: Path) -> dict[str, str]:
    """Every file git sees in the working tree but those of this folder, with a hash of each."""
    listed = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],  # noqa: S607
        cwd=REPO,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split("\0")
    files = [REPO / file for file in listed if file]
    return {
        str(file.relative_to(REPO)): sha256(file.read_bytes()).hexdigest()
        for file in files
        if file.is_file() and not file.is_relative_to(folder) and not of_another_run(file)
    }


def of_another_run(file: Path) -> bool:
    """Whether this test, run a second time in the same working tree, made the file."""
    return file.is_relative_to(HARNESSES) and file.relative_to(HARNESSES).parts[0].startswith(
        _PREFIX
    )


def run_kit(name: str) -> tuple[int, str]:
    """Runs the whole kit but this file, as the README says to, and returns what it printed."""
    kit = subprocess.Popen(  # noqa: S603
        [
            *(sys.executable, "-m", "pytest", "adapter_kit", "--verbose"),
            *("--harness", name, f"--ignore={Path(__file__).relative_to(REPO / 'eval')}"),
        ],
        cwd=REPO / "eval",
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        # An interrupt reaches this test alone, which then passes it on once.
        start_new_session=True,
    )
    try:
        printed, _ = kit.communicate()
        return kit.returncode, printed
    finally:
        if kit.poll() is None:
            # As Ctrl-C does, so that the kit removes what it started.
            kit.send_signal(signal.SIGINT)
            kit.communicate()


def images_of(name: str) -> list[str]:
    """The image of every release, each named after this one."""
    named = ["--filter", f"reference={name}-*"]
    listed = docker("image", "ls", "--format", "{{.Repository}}:{{.Tag}}", *named)
    return listed.stdout.split()


def containers_of(image: str) -> list[str]:
    return docker("ps", "--all", "--quiet", "--filter", f"ancestor={image}").stdout.split()
