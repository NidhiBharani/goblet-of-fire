"""Pytest fixtures. A test that asks for `harness` runs once for each harness folder."""

from collections.abc import Iterator

import pytest

from adapter_kit.trials import Harness, Trials, read_manifests


def pytest_addoption(parser: pytest.Parser) -> None:
    names = sorted(read_manifests())
    parser.addoption("--harness", choices=names, help="Run the adapter test kit for this one only.")


def _chosen(config: pytest.Config) -> list[str]:
    name = config.getoption("--harness")
    return [name] if name else sorted(read_manifests())


def pytest_generate_tests(metafunc: pytest.Metafunc) -> None:
    if "harness" in metafunc.fixturenames:
        names = _chosen(metafunc.config)
        metafunc.parametrize("harness", [Harness(read_manifests()[n]) for n in names], ids=names)


@pytest.fixture(scope="session")
def trials(request: pytest.FixtureRequest) -> Iterator[Trials]:
    manifests = read_manifests()
    with Trials.started([manifests[name] for name in _chosen(request.config)]) as trials:
        yield trials
