from concurrent.futures import ThreadPoolExecutor
from math import sqrt
from typing import Any

import pytest
from fastapi.testclient import TestClient

from grading.app import app

# The design of the simulated power table of docs/prd/run-size.md: 12 main tasks of 5 trials, every
# task at the stated pass rates, 1,500 runs. The table judges its comparison at the strictest Holm
# step of three, which is what one comparison at the level 1 - 0.05 / 3 meets.
POWER_TABLE = {
    "tasks": 12,
    "trials": 5,
    "comparisons": 1,
    "variation": 0,
    "level": 1 - 0.05 / 3,
    "runs": 1500,
    "seed": 2208,
}


def standard_error(share: float) -> float:
    """How far a share of 1,500 simulated runs typically lies from the true one."""
    return sqrt(share * (1 - share) / 1500)


# False verdicts may be 5% of the runs, and three standard errors are 0.017 more: 0.067.
FALSE_VERDICTS = 0.05 + 3 * standard_error(0.05)


def effect(baseline: float, config: float) -> dict[str, float]:
    return {"baseline_pass_rate": baseline, "config_pass_rate": config}


def calibrate(*effects: dict[str, float], **design: float) -> dict[str, Any]:
    request = {**POWER_TABLE, "effects": effects, **design}
    response = TestClient(app).post("/statistical-calibration", json=request)
    assert response.status_code == 200, response.text
    return response.json()


def test_6_main_tasks_never_get_a_verdict() -> None:
    design = {"tasks": 6, "comparisons": 3, "level": 0.95}
    [large] = calibrate(effect(0.2, 0.8), **design)["effects"]

    assert large["verdicts"] == {"better": 0, "worse": 0, "inconclusive": 0, "no_verdict": 1}
    assert large["stopped_by"] == [
        {
            "rule": "too_few_main_tasks",
            "main_tasks": 6,
            "needed": 10,
            "fix": "Compare at least 10 main tasks.",
        }
    ]


@pytest.mark.parametrize(
    ("before", "after", "found"), [(0.2, 0.8, 1), (0.4, 0.8, 0.91), (0.5, 0.75, 0.45)]
)
def test_a_real_gap_is_found_as_often_as_the_power_table_says(
    before: float, after: float, found: float
) -> None:
    [gap] = calibrate(effect(before, after))["effects"]

    # The table's share comes from 1,500 runs too, so both have a standard error. Three of their
    # difference are 0.031 at 0.91 and 0.054 at 0.45. The table rounds to 0.01, hence the 0.005.
    tolerance = 3 * sqrt(2) * standard_error(found) + 0.005
    assert gap["verdicts"]["better"] == pytest.approx(found, abs=tolerance)
    assert gap["verdicts"]["worse"] <= 0.005
    assert gap["verdicts"]["no_verdict"] == 0
    assert gap["stopped_by"] == []


def test_no_effect_gets_a_verdict_as_seldom_as_the_power_table_says() -> None:
    [none] = calibrate(effect(0.5, 0.5))["effects"]

    # Three standard errors of the difference, as above: 0.011, and 0.005 for the rounding.
    assert none["any_false_verdict"] == pytest.approx(0.01, abs=0.016)
    assert none["any_false_verdict"] == pytest.approx(
        none["verdicts"]["better"] + none["verdicts"]["worse"]
    )


# 32 main tasks, as the sample set has. With 12, hardly any task differs at 99%.
@pytest.mark.parametrize("pass_rate", [0.5, 0.95, 0.99])
def test_with_no_real_difference_a_false_verdict_is_rare(pass_rate: float) -> None:
    [none] = calibrate(effect(pass_rate, pass_rate), tasks=32, level=0.95)["effects"]

    assert none["verdicts"]["better"] + none["verdicts"]["worse"] <= FALSE_VERDICTS
    # Every run is accounted for.
    assert sum(none["verdicts"].values()) == pytest.approx(1)


def test_with_three_comparisons_any_false_verdict_among_them_is_as_rare() -> None:
    result = calibrate(effect(0.5, 0.5), comparisons=3, level=0.95)
    [none] = result["effects"]

    assert none["any_false_verdict"] <= FALSE_VERDICTS
    # Any of three is false more often than the first alone.
    assert none["any_false_verdict"] > none["verdicts"]["better"] + none["verdicts"]["worse"]
    assert result["runs"] == 1500
    assert result["method"] == {
        "test": "paired_permutation",
        "correction": "holm",
        "comparisons": 3,
        "resamples": 10_000,
        "seed": 2208,
    }


def test_beside_a_real_gap_only_the_other_comparisons_can_be_false() -> None:
    design = {"runs": 200, "level": 0.95}
    [alone] = calibrate(effect(0.2, 0.8), **design)["effects"]
    [beside_two] = calibrate(effect(0.2, 0.8), **design, comparisons=3)["effects"]

    assert alone["any_false_verdict"] is None
    # The gap is found nearly every time. At 200 runs three standard errors of 5% are 0.046.
    assert beside_two["verdicts"]["better"] >= 0.95
    assert beside_two["any_false_verdict"] <= 0.05 + 0.046


@pytest.mark.parametrize(("before", "after"), [(0.5, 0.5), (0.5, 0.75)])
def test_the_interval_holds_the_true_gap_in_about_its_stated_share_of_runs(
    before: float, after: float
) -> None:
    # 32 tasks that differ in how much they change, and enough trials to tell.
    design = {"tasks": 32, "trials": 20, "variation": 0.3, "level": 0.95}
    interval = calibrate(effect(before, after), **design)["effects"][0]["interval"]

    # Three standard errors of 95% are 0.017.
    assert interval["level"] == pytest.approx(0.95)
    assert interval["coverage"] == pytest.approx(0.95, abs=3 * standard_error(0.95))


def test_an_interval_errs_on_the_wide_side_when_every_task_changes_alike() -> None:
    # Resampling the trials within each task adds their luck to what the tasks already show of it.
    # When the tasks differ by luck alone, that counts it twice.
    [gap] = calibrate(effect(0.4, 0.8), level=0.95)["effects"]

    assert gap["interval"]["coverage"] > 0.95


def test_the_same_seed_gives_the_same_answer_whatever_else_is_asked_for() -> None:
    none, medium = effect(0.4, 0.4), effect(0.4, 0.8)
    design = {"runs": 100, "comparisons": 2, "variation": 0.2}
    both = calibrate(none, medium, **design, seed=7)

    assert [each["effect"] for each in both["effects"]] == [none, medium]
    assert calibrate(none, medium, **design, seed=7) == both
    assert calibrate(medium, **design, seed=7)["effects"] == both["effects"][1:]
    assert calibrate(none, medium, **design, seed=8)["effects"] != both["effects"]


def test_a_request_with_a_field_at_fault_is_refused() -> None:
    request = {**POWER_TABLE, "effects": [effect(20, 0.8)]}
    response = TestClient(app).post("/statistical-calibration", json=request)

    assert response.status_code == 422
    assert [fault["loc"] for fault in response.json()["detail"]] == [
        ["body", "effects", 0, "baseline_pass_rate"]
    ]


def test_a_pattern_is_graded_the_same_while_a_calibration_goes_on() -> None:
    # The time a pattern may take is counted in processor time of the whole process. This one takes
    # about a tenth of what it may, and does not match.
    request = {
        "checks": [{"name": "Slow", "type": "final_answer_matches", "pattern": "(a|aa)+$"}],
        "final_answer": "a" * 26 + "b",
        "files": [],
    }
    client = TestClient(app)
    with ThreadPoolExecutor() as threads:
        calibration = threads.submit(calibrate, effect(0.5, 0.5), comparisons=3)
        outcomes: set[str] = set()
        while not calibration.done():
            grade = client.post("/grade", json=request).json()
            outcomes.add(grade["checks"][0]["outcome"])
        calibration.result()

    assert outcomes == {"failed"}


def test_a_changed_config_can_be_the_reference_of_another_true_effect() -> None:
    # A and C always fail, B always passes. The second comparison is genuinely worse,
    # so there is no unchanged pair on which to count a false verdict.
    request = {
        **POWER_TABLE,
        "runs": 2,
        "effects": [effect(0, 1)],
        "comparisons": 2,
        "pairs": [{"reference": "A", "config": "B"}, {"reference": "B", "config": "C"}],
    }
    response = TestClient(app).post("/statistical-calibration", json=request)
    assert response.status_code == 200, response.text
    [gap] = response.json()["effects"]
    assert gap["verdicts"]["better"] == 1
    assert gap["any_false_verdict"] is None
    request["comparisons"] = 3
    assert TestClient(app).post("/statistical-calibration", json=request).status_code == 422
