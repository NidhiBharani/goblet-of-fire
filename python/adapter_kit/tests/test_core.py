"""The platform core names no harness (HAR-01)."""

import re
import subprocess

import pytest

from adapter_kit import read_manifests
from adapter_kit.trials import REPO

CORE = [
    "apps/api",
    "apps/gateway",
    "apps/canned-model",
    "packages/contracts",
    "python/adapter_kit",
    "python/contracts",
    "python/runner",
]


def core_files() -> list[str]:
    listed = ["git", "ls-files", "--cached", "--others", "--exclude-standard", *CORE]
    files = subprocess.run(  # noqa: S603
        listed, cwd=REPO, capture_output=True, text=True, check=True
    ).stdout.splitlines()
    # A document may name a harness. Code, tests and data may not.
    return [file for file in files if not file.endswith(".md") and (REPO / file).is_file()]


def naming(name: str) -> re.Pattern[str]:
    """The name as a word, also inside runName, name_adapter and NameAdapter, but not in rename."""
    words = [re.escape(word) for word in name.split("-")]
    lower = "[-_]?".join(words)
    capital = "".join(word.capitalize() for word in words)
    camel = words[0] + "".join(word.capitalize() for word in words[1:])
    upper = "[-_]?".join(word.upper() for word in words)
    return re.compile(
        rf"(?<![A-Za-z0-9])(?:{lower}|{camel})(?![a-z0-9])"
        rf"|(?<![A-Z]){capital}(?![a-z0-9])"
        rf"|(?<![A-Za-z0-9]){upper}(?![A-Za-z0-9])"
    )


def test_core_names_no_harness() -> None:
    files = core_files()
    assert len(files) > 50
    found = [
        f"{file}:{number}: {line.strip()}"
        for name in read_manifests()
        for file in files
        for number, line in enumerate((REPO / file).read_text().splitlines(), start=1)
        if naming(name).search(line)
    ]

    assert found == []


@pytest.mark.parametrize(
    "line",
    ["some-harness", "runSomeHarness", "some_harness_adapter", "someHarness", "SOME_HARNESS"],
)
def test_finds_a_name_however_it_is_written(line: str) -> None:
    assert naming("some-harness").search(line)


@pytest.mark.parametrize("line", ["awesome-harness", "SomeHarnesses", "some harness"])
def test_leaves_other_words_alone(line: str) -> None:
    assert not naming("some-harness").search(line)


def test_every_folder_has_the_name_in_its_manifest() -> None:
    folders = {file.parent.name for file in (REPO / "python" / "harnesses").glob("*/manifest.json")}

    assert folders == set(read_manifests())
