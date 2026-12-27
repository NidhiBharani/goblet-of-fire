import subprocess
import sys


def run(*args):
    return subprocess.run([sys.executable, "label.py", *args], capture_output=True, text=True)


def test_labels():
    assert run("oak").stdout == "oak\n"
    assert run("oak", "--copies", "3").stdout == "oak\n" * 3
    help_text = run("--help").stdout
    assert help_text.count("--copies") >= 2 and "copies" in help_text.replace("--copies", "").lower()
    for n in ("0", "-2"):
        error = run("oak", "--copies", n)
        assert error.returncode == 2 and not error.stdout
        assert "positive" in error.stderr.lower() and "copies" in error.stderr.lower()
