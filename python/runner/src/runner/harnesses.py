"""Finds a harness by the name in its manifest. Nothing here knows which harnesses exist."""

from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

from contracts import HarnessManifest
from runner.adapter import HarnessAdapter

HARNESSES = Path("/app/harnesses")


def find_harness(name: str) -> tuple[HarnessManifest, HarnessAdapter]:
    for file in HARNESSES.glob("*/manifest.json"):
        manifest = HarnessManifest.model_validate_json(file.read_text())
        if manifest.name == name:
            return manifest, _load(file.with_name("adapter.py"))
    raise LookupError(f'No harness named "{name}" is installed in this image.')


def _load(file: Path) -> HarnessAdapter:
    spec = spec_from_file_location(f"harness_{file.parent.name}", file)
    if not spec or not spec.loader:
        raise ImportError(f"Cannot load {file}")
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.Adapter()
