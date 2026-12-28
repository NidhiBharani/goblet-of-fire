from pathlib import Path


def test_firing():
    expr = Path("tile.expr").read_text().strip()
    for x in (-4, 0, 1, 8):
        assert eval(expr, {"__builtins__": {}}, {"x": x}) == x * 2
    assert Path("fired.txt").read_text() == "K7|" + expr + "\n"
