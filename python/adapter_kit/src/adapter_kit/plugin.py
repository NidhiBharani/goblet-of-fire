"""Pytest fixtures. A test that asks for `harness` runs once for each harness folder."""

from collections.abc import Iterator

import pytest

from adapter_kit.trials import Harness, Trials, builds, read_manifests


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
