from typing import Any

import pytest
from fastapi.testclient import TestClient

from grading.app import app

# The inputs of the Run size sheet, docs/prd/run-size.md.
RUN_SIZE = {
    "tasks": 32,
    "trials": 5,
    "configs": 4,
    "comparisons": 3,
    "baseline_pass_rate": 0.95,
    "expected_pass_rate": 0.99,
    "variation": 0.2,
    "level": 0.95,
    "seed": 2208,
}


def plan(**changes: float) -> dict[str, Any]:
    response = TestClient(app).post("/sample-size", json={**RUN_SIZE, **changes})
    assert response.status_code == 200, response.text
    return response.json()


def test_the_approximation_gives_the_figures_of_the_run_size_sheet() -> None:
    result = plan()

    assert result["trials_to_run"] == 640
    assert result["approximation"] == {
        "interval_half_width": pytest.approx(0.0960206765224006),
        "detectable": False,
        "tasks_required": 337,
        "tasks_required_with_twice_the_trials": 299,
        "tasks_required_with_half_the_variation": 141,
        "largest_hidden_difference": 0.09375,
    }


def test_equal_pass_rates_give_no_gap_and_not_a_number() -> None:
    result = plan(baseline_pass_rate=0.95, expected_pass_rate=0.95)

    assert result["approximation"]["detectable"] is False
    assert result["approximation"]["tasks_required"] == "no_gap"
    assert result["approximation"]["tasks_required_with_twice_the_trials"] == "no_gap"
    assert result["approximation"]["tasks_required_with_half_the_variation"] == "no_gap"


def test_a_plan_with_no_main_task_yet_still_learns_how_many_it_takes() -> None:
    result = plan(tasks=0)

    assert result["trials_to_run"] == 0
    assert result["approximation"]["interval_half_width"] is None
    assert result["approximation"]["largest_hidden_difference"] is None
    assert result["approximation"]["detectable"] is False
    assert result["approximation"]["tasks_required"] == 337


def test_the_level_asked_for_sets_the_bar_of_the_approximation() -> None:
    # NORMSINV(1 - 0.01 / 6) = 2.93520 from a table; x sqrt((0.0574 / 5 + 0.04) / 32) = 0.1177.
    result = plan(level=0.99)

    assert result["approximation"]["interval_half_width"] == pytest.approx(0.1177, abs=0.0001)


# A design of the calibration (docs/prd/run-size.md): memory lifts its tasks from 20% to 80%, with
# every task at those pass rates.
MEMORY = {"baseline_pass_rate": 0.2, "expected_pass_rate": 0.8, "variation": 0}


def test_12_memory_tasks_are_sufficient_and_6_are_not() -> None:
    enough = plan(**MEMORY, tasks=12)["simulated"]
    too_few = plan(**MEMORY, tasks=6)["simulated"]

    assert enough["main_tasks"] == "sufficient"
    assert too_few["main_tasks"] == "too_few"
    # More than the 6 that are too few, and no more than the 12 that are sufficient.
    assert 6 < enough["tasks_required"] <= 12
    assert too_few["tasks_required"] == enough["tasks_required"]


# The rows of the simulated power table that have 12 memory tasks, which are found 100%, 91% and 45%
# of the time. Only the first two reach 80%.
@pytest.mark.parametrize(
    ("before", "after", "main_tasks"),
    [(0.2, 0.8, "sufficient"), (0.4, 0.8, "sufficient"), (0.5, 0.75, "too_few")],
)
def test_12_tasks_are_judged_as_the_calibration_figures_say(
    before: float, after: float, main_tasks: str
) -> None:
    result = plan(tasks=12, baseline_pass_rate=before, expected_pass_rate=after, variation=0)

    assert result["simulated"]["main_tasks"] == main_tasks


def test_equal_pass_rates_have_no_simulated_answer_either() -> None:
    simulated = plan(baseline_pass_rate=0.95, expected_pass_rate=0.95)["simulated"]

    assert simulated == {
        "main_tasks": "no_gap",
        "tasks_required": "no_gap",
        "detectable_gap": None,
    }


def test_too_few_tasks_come_with_the_gap_they_could_detect() -> None:
    result = plan(tasks=12, baseline_pass_rate=0.5, expected_pass_rate=0.75, variation=0)
    gap = result["simulated"]["detectable_gap"]

    # The power table finds 25 points 45% of the time with 12 tasks, so it takes more than that. The
    # approximation needs (2.394 + 0.84) x sqrt((0.25 + 0.85 x 0.15) / 5 / 12) = 0.257 for 35
    # points, which is already within reach.
    assert 0.25 < gap["difference"] <= 0.35
    assert gap["pass_rate"] == pytest.approx(0.5 + gap["difference"])

    # What it names is within reach of the same plan.
    there = plan(tasks=12, baseline_pass_rate=0.5, expected_pass_rate=gap["pass_rate"], variation=0)
    assert there["simulated"]["main_tasks"] == "sufficient"
    assert there["simulated"]["detectable_gap"] is None


def test_a_baseline_with_no_room_above_it_gets_the_fall_it_could_detect() -> None:
    gap = plan(tasks=32)["simulated"]["detectable_gap"]

    # From 95% the pass rate can rise by 5 points at most, and the sheet's half-width at 32 tasks
    # is already 9.6 points. A fall has the room.
    assert gap["difference"] < -0.096
    assert gap["pass_rate"] == pytest.approx(0.95 + gap["difference"])


@pytest.mark.parametrize("tasks", [0, 9])
def test_fewer_than_10_main_tasks_could_detect_no_gap_at_all(tasks: int) -> None:
    # They get no verdict, however large the gap (docs/prd/rules.md, Verdict method, step 9).
    simulated = plan(tasks=tasks, baseline_pass_rate=0, expected_pass_rate=1)["simulated"]

    assert simulated == {
        "main_tasks": "too_few",
        "tasks_required": 10,
        "detectable_gap": None,
    }


# From 95% the gap changes sides on the way: 21 tasks can detect only a fall, 150 a rise too.
@pytest.mark.parametrize(("before", "after"), [(0.95, 0.99), (0.5, 0.55)])
def test_more_tasks_never_make_the_detectable_gap_larger(before: float, after: float) -> None:
    gaps = [
        plan(tasks=tasks, baseline_pass_rate=before, expected_pass_rate=after)["simulated"][
            "detectable_gap"
        ]
        for tasks in (10, 20, 21, 150)
    ]
    sizes = [abs(gap["difference"]) for gap in gaps]

    assert sizes == sorted(sizes, reverse=True)
    assert sizes[-1] < sizes[0]


@pytest.mark.parametrize(("before", "after"), [(0.95, 0.99), (0.6, 0.45)])
def test_more_comparisons_never_lower_the_tasks_required(before: float, after: float) -> None:
    # Every plan here has enough tasks.
    plans = [
        plan(
            tasks=2000, comparisons=comparisons, baseline_pass_rate=before, expected_pass_rate=after
        )
        for comparisons in (1, 2, 3, 10)
    ]
    for part in ("simulated", "approximation"):
        required = [plan[part]["tasks_required"] for plan in plans]
        assert required == sorted(required)
        assert required[-1] > required[0]


def test_a_gap_that_takes_more_tasks_than_are_tried_is_said_to_take_too_many() -> None:
    # The approximation is ((2.394 + 0.84) / 0.01)^2 x (0.0859 / 5 + 0.04) = 5,981 tasks.
    result = plan(expected_pass_rate=0.96)

    assert result["simulated"]["main_tasks"] == "too_few"
    assert result["simulated"]["tasks_required"] == "too_many"
    assert result["approximation"]["tasks_required"] == 5981


def test_the_simulated_answer_is_near_the_approximation_where_both_hold() -> None:
    # Pass rates away from 0 and 1, and enough tasks for sums to follow the normal curve, are what
    # the formula assumes. (2.394 + 0.84)^2 x (0.49 / 5 + 0.01) / 0.1^2 = 113. The variation takes
    # 2% of the chance within a task, and a share of 1,500 runs has a standard error of 0.01, which
    # moves the tasks by about 2%. 10% leaves room for both.
    result = plan(baseline_pass_rate=0.5, expected_pass_rate=0.6, variation=0.1)

    assert result["approximation"]["tasks_required"] == 113
    assert result["simulated"]["tasks_required"] == pytest.approx(113, rel=0.1)


def test_the_same_seed_gives_the_same_answer_and_the_method_is_named() -> None:
    once = plan(seed=7, tasks=200)

    assert once == plan(seed=7, tasks=200)
    assert once["simulated"] != plan(seed=8, tasks=200)["simulated"]
    assert once["method"] == {
        "test": "paired_permutation",
        "power": 0.8,
        "runs": 1500,
        "most_tasks": 2000,
        "seed": 7,
    }


# Pass rates cannot vary this much around these means, or hardly vary at all.
@pytest.mark.parametrize("variation", [1, 0.2395829, 1e-150])
def test_any_variation_gets_an_answer(variation: float) -> None:
    assert plan(variation=variation, tasks=2000)["simulated"]["main_tasks"] == "sufficient"


def test_a_request_with_a_field_at_fault_is_refused() -> None:
    response = TestClient(app).post("/sample-size", json={**RUN_SIZE, "baseline_pass_rate": 95})

    assert response.status_code == 422
    assert [fault["loc"] for fault in response.json()["detail"]] == [["body", "baseline_pass_rate"]]
