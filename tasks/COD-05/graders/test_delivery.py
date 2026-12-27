import ast
from pathlib import Path


def test_helper():
    tree = ast.parse(Path("docket.py").read_text())
    assert len([n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef)]) >= 2


def test_render():
    from docket import render

    assert render([]) == ""
    assert render([(" a ", 1), (" ", 4), ("b", 0), (" a ", 1)]) == "A: 1 box\nB: 0 boxes\nA: 1 box"
