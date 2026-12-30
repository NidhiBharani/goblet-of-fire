"""Production code and build scripts must discover harnesses without a registry of names."""

import json
import re
import subprocess

import pytest

from adapter_kit import read_manifests
from adapter_kit.trials import REPO

CORE = [
    "apps/api",
    "apps/gateway",
    "apps/egress-proxy",
    "apps/canned-model",
    "packages/contracts",
    "eval/adapter_kit",
    "eval/contracts",
    "eval/runner",
]
AROUND = [
    ".dockerignore",
    ".env.example",
    ".github",
    "Dockerfile",
    "compose.yaml",
    "package.json",
    "pnpm-workspace.yaml",
    "eval/.dockerignore",
    "eval/Dockerfile",
    "eval/pyproject.toml",
]


def shared_files() -> list[str]:
    listed = ["git", "ls-files", "--cached", "--others", "--exclude-standard", *CORE, *AROUND]
    files = subprocess.run(  # noqa: S603
        listed, cwd=REPO, capture_output=True, text=True, check=True
    ).stdout.splitlines()
    # End-to-end fixtures intentionally select real installed releases. Enforce discovery
    # in the loader, kit, service implementations and build files that ship to users.
    return [
        file
        for file in files
        if not file.endswith(".md")
        and not file.startswith("apps/api/test/")
        and (REPO / file).is_file()
    ]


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


def test_recorded_harnesses_are_installed_releases() -> None:
    # This generated recording contains real build names, just like a live trial.
    pages = json.loads((REPO / "apps/api/demo/recording.json").read_text())
    manifests = read_manifests()
    [versions] = [page for path, page in pages.items() if path.endswith("/config-versions")]
    assert versions
    for version in versions:
        harness = version["harness"]
        manifest = manifests[harness["name"]]
        assert harness["version"] in [manifest.version, *(v.root for v in manifest.other_versions)]


def test_no_shared_file_names_a_harness() -> None:
    files = shared_files()
    assert len(files) > 50
    found = [
        f"{file}:{number}: {line.strip()}"
        for name in read_manifests()
        for file in files
        if file != "apps/api/demo/recording.json"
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
    folders = {file.parent.name for file in (REPO / "eval" / "harnesses").glob("*/manifest.json")}

    assert folders == set(read_manifests())
