"""Finds the harness by its manifest. Nothing here knows which harnesses exist."""

from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

from contracts import HarnessManifest
from runner.adapter import AdapterFactory

HARNESSES = Path("/app/harnesses")


def find_folder() -> Path:
    """The folder of the harness in this image. Each image has one."""
    files = list(HARNESSES.glob("*/manifest.json"))
    if len(files) != 1:
        raise LookupError(f"This image must have one harness in {HARNESSES}, not {len(files)}.")
    return files[0].parent


def find_harness() -> tuple[HarnessManifest, AdapterFactory]:
    folder = find_folder()
    manifest = HarnessManifest.model_validate_json((folder / "manifest.json").read_bytes())
    if manifest.command is not None:
        from runner.process_adapter import ProcessAdapter

        return manifest, lambda: ProcessAdapter(manifest, folder)
    return manifest, _load(folder / "adapter.py")


def _load(file: Path) -> AdapterFactory:
    spec = spec_from_file_location(f"harness_{file.parent.name}", file)
    if not spec or not spec.loader:
        raise ImportError(f"Cannot load {file}")
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.Adapter
