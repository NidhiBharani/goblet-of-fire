"""The grading service, called as the platform calls it."""

from typing import Any

from fastapi.testclient import TestClient

from grading.app import app

_RESULTS = {"p": "passed", "f": "failed", "a": "awaiting_diagnosis", "n": "not_scored"}

DEFAULTS: dict[str, Any] = {
    "level": 0.95,
    "minimum_difference": None,
    "maximum_unscored": 0.05,
    "exploratory": False,
    "awaiting_diagnosis": "count_as_failures",
    "cancelled": False,
    "seed": 2208,
}
"""What the platform sends when nobody changed the analysis settings."""


def post(path: str, body: object) -> Any:  # noqa: ANN401
    response = TestClient(app).post(path, json=body)
    assert response.status_code == 200, response.text
    return response.json()


def trials(letters: str) -> list[dict[str, Any]]:
    """One trial for each letter: p passed, f failed, a awaiting diagnosis, n not scored. They all
    cost and took the same."""
    used = {"cost_usd": 0.01, "duration_ms": 60_000, "tokens": 50_000}
    return [{"result": _RESULTS[letter], **used} for letter in letters]


def compare_one(*tasks: dict[str, Any], **settings: object) -> dict[str, Any]:
    """The answer about config-1 beside the baseline. The tasks need no names."""
    request: dict[str, Any] = {
        "baseline": "baseline",
        "comparisons": [{"config": "config-1", "planned_groups": []}],
        "tasks": [{"task": f"task-{number}", **each} for number, each in enumerate(tasks)],
        **DEFAULTS,
        **settings,
    }
    return post("/compare", request)
