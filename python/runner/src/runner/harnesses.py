"""Finds the harness by its manifest. Nothing here knows which harnesses exist."""

from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

from contracts import HarnessManifest
from runner.adapter import HarnessAdapter

HARNESSES = Path("/app/harnesses")


def find_harness() -> tuple[HarnessManifest, HarnessAdapter]:
    """The harness in this image. Each image has one."""
    files = list(HARNESSES.glob("*/manifest.json"))
    if len(files) != 1:
        raise LookupError(f"This image must have one harness in {HARNESSES}, not {len(files)}.")
    manifest = HarnessManifest.model_validate_json(files[0].read_text())
    return manifest, _load(files[0].with_name("adapter.py"))


def _load(file: Path) -> HarnessAdapter:
    spec = spec_from_file_location(f"harness_{file.parent.name}", file)
    if not spec or not spec.loader:
        raise ImportError(f"Cannot load {file}")
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.Adapter()
