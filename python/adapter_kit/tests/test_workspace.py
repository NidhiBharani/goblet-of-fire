"""Incoming TaskStep inputs are real files, including when names are already in use."""

from pathlib import Path

import pytest

from contracts import StartingFile
from runner.workspace import Workspace


@pytest.mark.parametrize(
    ("name", "renamed"),
    [
        ("data/input.txt", "data/input.1.txt"),
        ("report.tar.gz", "report.tar.1.gz"),
        ("README", "README.1"),
        (".env", ".env.1"),
    ],
)
def test_existing_input_is_preserved(tmp_path: Path, name: str, renamed: str) -> None:
    workspace = Workspace(tmp_path, [StartingFile(path=name, content="original")])
    workspace.write_starting_files()
    incoming = StartingFile(path=name, content="new input")
    paths = workspace.introduce([incoming])
    assert [p.root for p in paths] == [renamed]
    assert (tmp_path / name).read_text() == "original"
    assert (tmp_path / renamed).read_text() == incoming.content


def test_numbering_skips_taken_and_requested_paths(tmp_path: Path) -> None:
    workspace = Workspace(tmp_path, [])
    (tmp_path / "a.csv").write_text("prior work")
    (tmp_path / "a.1.csv").mkdir()
    (tmp_path / "a.2.csv").symlink_to(tmp_path / "missing")
    paths = workspace.introduce(
        [StartingFile(path="a.csv", content="new"), StartingFile(path="a.3.csv", content="other")]
    )
    assert [p.root for p in paths] == ["a.4.csv", "a.3.csv"]
    assert not (tmp_path / "missing").exists()
    assert (tmp_path / "a.4.csv").read_text() == "new"
    assert (tmp_path / "a.3.csv").read_text() == "other"
    again = workspace.introduce([StartingFile(path="a.csv", content="next")])
    assert again[0].root == "a.5.csv"


def test_blocked_folder_uses_nearest_safe_directory(tmp_path: Path) -> None:
    root = tmp_path / "workspace"
    root.mkdir()
    (root / "link").symlink_to(tmp_path, target_is_directory=True)
    (root / "file").write_text("prior work")
    paths = Workspace(root, []).introduce(
        [StartingFile(path=f"{folder}/test.txt", content=folder) for folder in ("link", "file")]
    )
    assert [p.root for p in paths] == ["test.1.txt", "test.2.txt"]
    assert (root / "test.1.txt").read_text() == "link"
    assert (root / "test.2.txt").read_text() == "file"
    assert not (tmp_path / "test.txt").exists()
    assert (root / "file").read_text() == "prior work"
