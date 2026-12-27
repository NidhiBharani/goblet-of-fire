"""Pytest fixtures. A test that asks for `harness` runs once for each harness folder."""

import json
from collections import defaultdict
from collections.abc import Iterator

import pytest

from adapter_kit.trials import HARNESSES, Harness, Trials, builds, read_manifests


def pytest_addoption(parser: pytest.Parser) -> None:
    names = sorted(read_manifests())
    parser.addoption("--harness", choices=names, help="Run the adapter test kit for this one only.")


def _chosen(config: pytest.Config) -> list[str]:
    name = config.getoption("--harness")
    return [name] if name else sorted(read_manifests())


def pytest_generate_tests(metafunc: pytest.Metafunc) -> None:
    if "harness" in metafunc.fixturenames:
        names = _chosen(metafunc.config)
        manifests = read_manifests()
        versions = [b for n in names for b in builds(manifests[n])]
        ids = [f"{b.name}-{b.version}" for b in versions]
        metafunc.parametrize("harness", [Harness(b) for b in versions], ids=ids)


@pytest.fixture(scope="session")
def trials(request: pytest.FixtureRequest) -> Iterator[Trials]:
    manifests = read_manifests()
    with Trials.started([manifests[name] for name in _chosen(request.config)]) as trials:
        yield trials


def _in_words(case: str, build: str) -> str:
    """The check a person reads on the adapters page. The build it ran on stands beside it there."""
    check, _, parameters = case.split("::")[-1].partition("[")
    words = check.removeprefix("test_").replace("_", " ")
    variant = parameters.removesuffix("]").replace(build, "").strip("-")
    return f"{words} ({variant})" if variant else words


class KitResults:
    """Only a complete run replaces a folder's results. Keep check names, never logs or inputs."""

    def __init__(self) -> None:
        self.checks: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
        self.outcomes: dict[str, bool] = {}

    def pytest_itemcollected(self, item: pytest.Item) -> None:
        if not isinstance(item, pytest.Function) or item.path.name != "test_adapters.py":
            return
        harness = item.callspec.params.get("harness")
        if not isinstance(harness, Harness):
            return
        build = harness.manifest
        self.checks[build.name][build.version].append(item.nodeid)

    def pytest_runtest_logreport(self, report: pytest.TestReport) -> None:
        if report.when == "call" or not report.passed:
            self.outcomes[report.nodeid] = report.passed

    def pytest_sessionfinish(self) -> None:
        for name, versions in self.checks.items():
            if any(case not in self.outcomes for cases in versions.values() for case in cases):
                continue
            results = {}
            for version, cases in versions.items():
                failures = [
                    _in_words(case, f"{name}-{version}")
                    for case in cases
                    if not self.outcomes[case]
                ]
                results[version] = {
                    "passed": len(cases) - len(failures),
                    "total": len(cases),
                    "failures": failures,
                }
            path = HARNESSES / name / "kit-results.json"
            text = json.dumps(results, indent=2) + "\n"
            if not path.exists() or path.read_text() != text:
                path.write_text(text)


def pytest_configure(config: pytest.Config) -> None:
    config.pluginmanager.register(KitResults())
