"""The files a trial starts with, and what became of them."""

import os
from collections.abc import Iterator, Sequence
from pathlib import Path

from contracts import OutputFile, StartingFile, TrialSpec

_LARGEST_FILE = 5_000_000
"""In bytes. The output carries no content for a larger file, only its name."""

_LARGEST_OUTPUT = 20_000_000
"""In bytes, over all files. An agent may leave behind far more than the platform can save, such as
every package it installed. The files past this are only named too."""


class Workspace:
    def __init__(self, root: Path, starting_files: Sequence[StartingFile]) -> None:
        self._root = root
        self._starting = {file.path: file.content.encode() for file in starting_files}

    def write_starting_files(self) -> None:
        for path, content in self._starting.items():
            file = self._root / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(content)

    def changed_files(self) -> list[OutputFile]:
        """Files that are new or differ from the starting files."""
        changed: list[OutputFile] = []
        room = _LARGEST_OUTPUT
        for path, content, size in self._read():
            if content is not None and content == self._starting.get(path):
                continue
            carried = content if content is not None and len(content) <= room else None
            room -= len(carried or b"")
            text = _as_text(carried)
            file = OutputFile(path=_as_name(path), content=text)
            if text is None:
                file.size = size
                file.omitted = "too_large" if carried is None else "not_text"
            changed.append(file)
        return changed

    def removed_files(self) -> list[str]:
        """Starting files that are gone."""
        left = set(self._paths())
        return [path for path in self._starting if path not in left]

    def _read(self) -> Iterator[tuple[str, bytes | None, int | None]]:
        for path in self._paths():
            file = self._root / path
            try:
                size = file.stat().st_size
                yield path, None if size > _LARGEST_FILE else file.read_bytes(), size
            except OSError:
                yield path, None, None

    def _paths(self) -> list[str]:
        """Every regular file, links to one inside the workspace included."""
        root = self._root.resolve()
        return sorted(
            file.relative_to(self._root).as_posix()
            for folder, _, names in os.walk(self._root)
            for file in (Path(folder) / name for name in names)
            if file.is_file() and file.resolve().is_relative_to(root)
        )


def _as_text(content: bytes | None) -> str | None:
    try:
        return content.decode() if content is not None else None
    except UnicodeDecodeError:
        return None


def _as_name(path: str) -> str:
    """The path as text. A name on disk may hold bytes that are none."""
    return os.fsencode(path).decode(errors="replace")


def install_skills(root: Path, spec: TrialSpec) -> dict[str, str]:
    """Install the locked profile outside the workspace, including supporting files."""
    versions: dict[str, str] = {}
    if spec.skills.mode != "off":
        for skill in spec.skills.profile:
            if skill.name in {".", ".."}:
                raise ValueError("A skill name cannot be a path")
            Workspace(root / skill.name, skill.files).write_starting_files()
            versions[skill.name] = str(skill.version)
    return versions
