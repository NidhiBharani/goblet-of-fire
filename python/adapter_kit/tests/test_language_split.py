"""PLT-07 and ADR-0001: the API coordinates, and the runner executes isolated harnesses.
The two sides meet only at the contracts generated from one JSON Schema source: the trial spec, the
trace event stream and the grading service's HTTP calls. So no code of one side imports or starts
code of the other, and no Python reaches the queue or the database.

A service starts its own container and answers over HTTP, so starting an image is not starting code.
"""

import ast
import re
import subprocess
from collections.abc import Iterator
from pathlib import PurePosixPath

import pytest

from adapter_kit.trials import REPO

NOT_SOURCE = (".claude/", "docs/")

GENERATOR = "packages/contracts/scripts/generate.ts"
"""Writes the contracts for both languages, so it alone starts a Python program."""

GATE = "package.json"
"""Runs the format, lint, types and tests of both languages. No service starts from it."""

THIS_FILE = "python/adapter_kit/tests/test_language_split.py"
"""Holds examples of what must be found."""

_JAVASCRIPT_FILES = {".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".vue"}
_PYTHON_FILES = {".py", ".pyi", ".pyw", ".pyx", ".ipynb"}
_SUFFIXES = {
    **dict.fromkeys(_JAVASCRIPT_FILES, "TypeScript"),
    **dict.fromkeys(_PYTHON_FILES, "Python"),
}
_NAMES = {
    "package.json": "TypeScript",
    "tsconfig.json": "TypeScript",
    "pyproject.toml": "Python",
    "requirements.txt": "Python",
    "uv.lock": "Python",
}


def _starts(programs: str, files: str) -> re.Pattern[str]:
    """A program that begins a command, or a source file as one of the words."""
    return re.compile(
        rf"(?:^|&&|[;|&(\n]|\b(?:exec|env|nohup)\s)\s*(?:[\w.~/${{}}-]*/)?(?:{programs})(?=$|[\s;|&)])"
        rf"|[\w)}}-]\.(?:{files})(?=$|[\s;|&)?#:])"
    )


_PYTHON_PROGRAM = _starts(
    r"python[\d.]*|uvx?|pip[\d.]*|pipx|poetry|uvicorn|gunicorn|fastapi|pytest|pyright|ruff",
    r"py|pyi|pyw|ipynb",
)
_JAVASCRIPT_PROGRAM = _starts(
    r"node|nodejs|npm|npx|pnpm|pnpx|yarn|corepack|bunx?|deno|tsx|ts-node|tsc|vite|vitest",
    r"tsx?|mts|cts|jsx?|mjs|cjs|vue",
)

_PYTHON_IN_JAVASCRIPT = {"python-shell", "pythonia", "pyodide", "node-calls-python", "pymport"}
_JAVASCRIPT_IN_PYTHON = {"execjs", "javascript", "js2py", "nodejs", "py_mini_racer", "quickjs"}
_STATE_IN_PYTHON = {
    *(
        "aiopg",
        "aioredis",
        "alembic",
        "asyncpg",
        "bullmq",
        "celery",
        "django",
        "dramatiq",
        "peewee",
    ),
    *("pg8000", "prisma", "psycopg", "psycopg2", "redis", "rq", "sqlalchemy", "sqlmodel", "valkey"),
}
_STATE_ADDRESS = re.compile(
    r"\b(?:redis|rediss|postgres|postgresql)(?:\+\w+)?://|\b(?:DATABASE|REDIS)_URL\b"
)

# What the text of a TypeScript, JSON or Docker file holds in quotes. Comments may say anything.
_COMMENT = re.compile(r"^\s*(?://|/?\*|#|<!--).*$", re.MULTILINE)
_QUOTED = re.compile(r"'((?:[^'\\\n]|\\.)*)'|\"((?:[^\"\\\n]|\\.)*)\"|`((?:[^`\\]|\\.)*)`")


def side_of(file: str) -> str:
    return "Python" if file.startswith("python/") else "TypeScript"


def language_of(file: str, text: str) -> str | None:
    path = PurePosixPath(file)
    if path.name in _NAMES:
        return _NAMES[path.name]
    if path.suffix in _SUFFIXES:
        return _SUFFIXES[path.suffix]
    # A program without a suffix names what runs it in its first line.
    first = text.partition("\n")[0]
    if first.startswith("#!"):
        if re.search(r"\b(?:python[\d.]*|uv)\b", first):
            return "Python"
        if re.search(r"\b(?:node|deno|bun|tsx)\b", first):
            return "TypeScript"
    return None


def problems(file: str, text: str) -> list[str]:
    """What breaks the split in one file, or nothing."""
    # A process adapter may target any runtime inside its own image.
    if re.fullmatch(r"python/harnesses/[^/]+/process/.+", file):
        return []
    # Only task and numbered TaskStep inputs, reference files and graders are task data.
    if re.fullmatch(
        r"tasks/[^/]+/(?:steps/[1-9][0-9]*/)?(?:files|solution/files|graders)/.+", file
    ):
        return []
    if file.startswith("apps/canned-model/scripts/") and file.endswith(".json"):
        return []
    language = language_of(file, text)
    side = side_of(file)
    if language not in (None, side):
        return [f"{file}: {language} on the {side} side"]
    # A document may say how to start either side.
    if file in (GENERATOR, GATE, THIS_FILE) or file.endswith(".md"):
        return []
    if side == "TypeScript":
        return [f"{file}: {found}" for found in _in_typescript(file, text)]
    # What an image installs is no worker source: a harness may be written in any language. The
    # adapter that drives it is Python, and is read below.
    if language != "Python":
        return [] if not text.startswith("#!") else [f"{file}: {f}" for f in _in_shell(text)]
    if PurePosixPath(file).suffix == ".py":
        return [f"{file}: {found}" for found in _in_python(text)]
    return [f"{file}: {found}" for found in _in_packages(text)]


def _in_typescript(file: str, text: str) -> Iterator[str]:
    code = _COMMENT.sub("", text)
    # The suite selector is the test gate. Only its pytest invocation crosses the split.
    if file == "packages/testing/runner.ts":
        code = re.sub(r"'uv',\s*'run',\s*'--directory',\s*'python',\s*'pytest',", "", code)
        code = code.replace("['python', 'harness'].includes(part)", "")
    if file == "packages/testing/tests/selection.test.ts":
        # The map tests iterate over arrays of literal example filenames.
        code = re.sub(r"for \(const \w+ of \[(?:\s*'[\w./-]+',?\s*)+\]\)", "", code)
    for match in _QUOTED.finditer(code):
        quoted = next(group for group in match.groups() if group is not None)
        # These literals are sent as data to a grader or typed into a task form.
        before = code[max(0, match.start() - 50) : match.start()]
        if (
            file.endswith((".test.ts", ".spec.ts")) or file == "apps/web/src/tasks/draft.ts"
        ) and re.search(
            r"(?:\b(?:path|command|content)\s*:|\b(?:suite|fill|toContain)\()\s*$", before
        ):
            continue
        # Test selection uses a group name and paths as data, including a changed-file example.
        if file == "packages/testing/selection.ts":
            if quoted == "python" and re.search(r"(?:\[|part ===|add\(file,)\s*$", before):
                continue
            if (
                quoted.startswith("python/")
                and quoted.endswith(".py")
                and re.search(r"file ===\s*$", before)
            ):
                continue
        if _PYTHON_PROGRAM.search(quoted):
            yield f"starts or imports Python: {quoted}"
        if quoted in _PYTHON_IN_JAVASCRIPT:
            yield f"runs Python through {quoted}"


def _in_shell(text: str) -> Iterator[str]:
    for line in _COMMENT.sub("", text).splitlines():
        if _JAVASCRIPT_PROGRAM.search(line):
            yield f"starts TypeScript or JavaScript: {line.strip()}"


def _in_python(text: str) -> Iterator[str]:
    tree = ast.parse(text)
    # A string that stands alone is a comment.
    # Provider manifests use package managers as keys, not as executable commands.
    keys = {id(key) for node in ast.walk(tree) if isinstance(node, ast.Dict) for key in node.keys}
    comments = {id(node.value) for node in ast.walk(tree) if isinstance(node, ast.Expr)}
    for node in ast.walk(tree):
        match node:
            case ast.Import(names=names):
                yield from _imports([alias.name for alias in names])
            case ast.ImportFrom(module=str(module)):
                yield from _imports([module])
            case ast.Constant(value=str(value)) if id(node) not in comments:
                if _JAVASCRIPT_PROGRAM.search(value) and not (value == "npm" and id(node) in keys):
                    yield f"starts TypeScript or JavaScript: {value}"
                if _STATE_ADDRESS.search(value):
                    yield f"reaches the queue or the database: {value}"
            case _:
                pass


def _imports(modules: list[str]) -> Iterator[str]:
    for module in modules:
        package = module.partition(".")[0]
        if package in _JAVASCRIPT_IN_PYTHON:
            yield f"runs JavaScript through {package}"
        if package in _STATE_IN_PYTHON:
            yield f"reaches the queue or the database through {package}"


def _in_packages(text: str) -> Iterator[str]:
    """In pyproject.toml, or in uv.lock, which also has what the packages themselves ask for."""
    for name in re.findall(r'"([A-Za-z0-9_-]+)', text):
        yield from _imports([name.lower().replace("-", "_")])


def source_files() -> list[str]:
    """Every file git has or would add, so that a new one counts before it is committed."""
    listed = ["git", "ls-files", "--cached", "--others", "--exclude-standard"]
    files = subprocess.run(  # noqa: S603
        listed, cwd=REPO, capture_output=True, text=True, check=True
    ).stdout.splitlines()
    return [file for file in files if not file.startswith(NOT_SOURCE) and (REPO / file).is_file()]


def test_the_two_languages_keep_to_their_sides() -> None:
    files = source_files()
    assert {side_of(file) for file in files} == {"Python", "TypeScript"}
    # Pictures and the like have no text to read.
    texts = {file: (REPO / file).read_text(errors="replace") for file in files}

    assert [found for file, text in texts.items() for found in problems(file, text)] == []


@pytest.mark.parametrize(
    ("file", "text"),
    [
        ("apps/api/src/score.py", ""),
        ("apps/gateway/pyproject.toml", ""),
        ("apps/a-new-service/run", "#!/usr/bin/env python3\n"),
        ("packages/contracts/models.pyi", ""),
        ("e2e/conftest.py", ""),
        ("packages/testing/report.py", ""),
        ("tasks/SUM-1/steps/zero/files/add.py", ""),
        ("tasks/SUM-1/steps/0/graders/test_add.py", ""),
        ("tasks/SUM-1/steps/1/solution/add.py", ""),
        ("tasks/SUM-1/steps/1/worker.py", ""),
        ("apps/tasks/SUM-1/steps/1/files/add.py", ""),
        ("python/runner/src/runner/queue.ts", ""),
        ("python/grading/src/grading/page.vue", ""),
        ("python/harnesses/new/adapter.mjs", ""),
        ("python/adapter_kit/package.json", "{}"),
        ("python/runner/start", "#!/usr/bin/env node\n"),
    ],
)
def test_finds_a_file_on_the_wrong_side(file: str, text: str) -> None:
    assert problems(file, text) != []


@pytest.mark.parametrize(
    ("file", "text"),
    [
        ("packages/testing/tests/selection.test.ts", "execFile('python/runner/run.py')"),
        ("packages/testing/runner.ts", "spawn('python', ['-m', 'grading'])"),
        ("packages/testing/selection.ts", "exec('python/runner/worker.py')"),
        ("apps/api/src/a.ts", "spawn('python3', ['-m', 'grading'])"),
        ("apps/api/src/a.ts", "execFileSync('uv', ['run', 'uvicorn', app])"),
        ("apps/api/src/a.ts", 'exec("cd python && python -m runner")'),
        ("apps/api/src/a.ts", "exec(`${folder}/.venv/bin/python -m runner`)"),
        ("apps/api/src/a.ts", "spawn(resolve(repo, 'python/grading/score.py'))"),
        ("apps/api/src/a.ts", "import { PythonShell } from 'python-shell';"),
        ("apps/web/src/A.vue", "<script>import x from '../../../python/a.py?raw';</script>"),
        ("apps/api/package.json", '{ "scripts": { "test": "uv run pytest" } }'),
        ("Dockerfile", 'CMD ["python", "-m", "grading"]'),
        ("python/runner/src/runner/a.py", "subprocess.run(['node', 'dist/main.js'])"),
        (
            "python/runner/src/runner/a.py",
            "subprocess.run('cd apps/api && pnpm start', shell=True)",
        ),
        ("python/runner/src/runner/a.py", "subprocess.run([str(REPO / 'apps/api/src/main.ts')])"),
        ("python/runner/src/runner/a.py", "docker('exec', name, 'node', '--eval', ask)"),
        ("python/runner/src/runner/a.py", "import execjs"),
        ("python/runner/build", "#!/bin/sh\nset -eu\nexec node build.mjs\n"),
    ],
)
def test_finds_one_side_importing_or_starting_the_other(file: str, text: str) -> None:
    assert problems(file, text) != []


@pytest.mark.parametrize(
    ("file", "text"),
    [
        ("python/grading/src/grading/a.py", "from redis.asyncio import Redis"),
        ("python/grading/src/grading/a.py", "import psycopg"),
        ("python/grading/src/grading/a.py", "url = os.environ['DATABASE_URL']"),
        ("python/grading/src/grading/a.py", "connect('postgresql://goblet@postgres/goblet')"),
        ("python/grading/pyproject.toml", 'dependencies = ["psycopg[binary]>=3"]'),
        ("python/uv.lock", '[[package]]\nname = "sqlalchemy"\n'),
    ],
)
def test_finds_python_at_the_queue_or_the_database(file: str, text: str) -> None:
    assert problems(file, text) != []


@pytest.mark.parametrize(
    ("file", "text"),
    [
        ("apps/api/src/a.ts", "// `python -m runner` runs in the container\n"),
        ("apps/api/src/a.ts", "resolve(repo, 'python/harnesses', file)"),
        ("apps/api/src/a.ts", "throw new Error('No Python here. The node is gone.')"),
        ("python/runner/src/runner/a.py", '"""node reads main.ts."""'),
        ("python/runner/src/runner/a.py", "raise ValueError('The node has no tests')"),
        ("python/harnesses/new/Dockerfile", "RUN npm install --prefix /opt/new new-harness"),
        ("README.md", "`uv run pytest`"),
        ("tasks/SUM-1/files/add.py", "print(42)"),
        ("tasks/SUM-1/steps/1/files/add.py", "print(42)"),
        ("tasks/SUM-1/steps/2/graders/test_add.py", "assert 40 + 2 == 42"),
        ("tasks/SUM-1/steps/12/solution/files/src/add.py", "print(42)"),
        ("apps/web/src/tasks/draft.ts", "{ command: 'pytest' }"),
        ("python/harnesses/new/process/adapter.mjs", "import fs from 'node:fs'"),
        ("python/harnesses/new/adapter.py", "provider = {'npm': 'sdk'}"),
        (GENERATOR, "execFileSync('uv', ['run', 'datamodel-codegen'])"),
    ],
)
def test_leaves_what_keeps_the_split_alone(file: str, text: str) -> None:
    assert problems(file, text) == []
