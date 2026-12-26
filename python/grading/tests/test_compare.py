from typing import Any

import pytest
from fastapi.testclient import TestClient

from grading.app import app

RESULTS = {"p": "passed", "f": "failed", "n": "not_scored"}


def task(name: str, baseline: str, config: str, *, main: bool = True) -> dict[str, Any]:
    """A task and its trials, one letter each: p passed, f failed, n not scored."""
    return {
        "task": name,
        "main": main,
        "baseline": [{"result": RESULTS[trial]} for trial in baseline],
        "config": [{"result": RESULTS[trial]} for trial in config],
    }


def compare(*tasks: dict[str, Any], level: float = 0.95, seed: int = 2208) -> dict[str, Any]:
    request = {"tasks": tasks, "level": level, "seed": seed}
    response = TestClient(app).post("/compare", json=request)
    assert response.status_code == 200, response.text
    return response.json()


def test_a_pass_rate_is_passed_trials_divided_by_scored_trials() -> None:
    result = compare(task("refund-limit", baseline="pfffn", config="ppfpn"))

    # Four of the five trials are scored on each side: 1 / 4 = 0.25 and 3 / 4 = 0.75.
    assert result["tasks"] == [
        {
            "task": "refund-limit",
            "main": True,
            "baseline": {"passed": 1, "scored": 4, "pass_rate": 0.25},
            "config": {"passed": 3, "scored": 4, "pass_rate": 0.75},
            "difference": 0.5,
        }
    ]


def test_a_task_with_half_or_fewer_of_its_trials_scored_in_one_config_is_left_out_of_both() -> None:
    result = compare(
        # Two of four scored is half, which is not more than half.
        task("half-scored", baseline="pppp", config="ppnn"),
        # Three of five scored is more than half.
        task("mostly-scored", baseline="ppfnn", config="ppppp"),
        task("none-scored", baseline="nnnn", config="pppp", main=False),
    )

    assert [task["task"] for task in result["tasks"]] == ["mostly-scored"]
    assert result["left_out"] == [
        {
            "task": "half-scored",
            "main": True,
            "baseline": {"scored": 4, "trials": 4},
            "config": {"scored": 2, "trials": 4},
        },
        {
            "task": "none-scored",
            "main": False,
            "baseline": {"scored": 0, "trials": 4},
            "config": {"scored": 4, "trials": 4},
        },
    ]


def up(count: int, *, repeats: int = 1) -> list[dict[str, Any]]:
    """Main tasks at +0.5: one of two trials passed, then both."""
    return [task(f"up-{n}", "pf" * repeats, "pp" * repeats) for n in range(count)]


def level_with(count: int, *, repeats: int = 1) -> list[dict[str, Any]]:
    """Main tasks at 0: one of two trials passed on each side."""
    return [task(f"level-{n}", "pf" * repeats, "fp" * repeats) for n in range(count)]


def down(count: int, *, repeats: int = 1) -> list[dict[str, Any]]:
    """Main tasks at -0.5: both trials passed, then one of two."""
    return [task(f"down-{n}", "pp" * repeats, "pf" * repeats) for n in range(count)]


def test_a_change_that_luck_explains_often_enough_is_inconclusive() -> None:
    main = compare(*up(6), *level_with(3), *down(1))["main_tasks"]

    # The mean is (6 x 0.5 + 3 x 0 - 0.5) / 10 = +0.25. The three zeros have no sign to flip, which
    # leaves 2^7 = 128 arrangements of the other seven. A sum as far from zero as 2.5 takes seven
    # signs alike (2 ways) or six of seven alike (2 x 7 = 14 ways): 16 / 128 = 0.125.
    assert main["tasks"] == 10
    assert main["difference"] == 0.25
    assert main["points"] == 25
    assert main["p_value"] == 0.125
    assert main["verdict"] == "inconclusive"


def test_ten_tasks_that_all_got_better_are_better() -> None:
    main = compare(*up(10))["main_tasks"]

    # Only all signs up and all signs down are as far from zero: 2 / 1024.
    assert main["difference"] == 0.5
    assert main["p_value"] == 2 / 1024
    assert main["verdict"] == "better"


def test_ten_tasks_that_all_got_worse_are_worse() -> None:
    main = compare(*down(10))["main_tasks"]

    assert main["difference"] == -0.5
    assert main["p_value"] == 2 / 1024
    assert main["verdict"] == "worse"


def test_the_level_asked_for_sets_the_bar_for_a_verdict() -> None:
    # The p-value is 2 / 1024 = 0.00195: below 1 - 0.99 and above 1 - 0.999.
    assert compare(*up(10), level=0.99)["main_tasks"]["verdict"] == "better"
    assert compare(*up(10), level=0.999)["main_tasks"]["verdict"] == "inconclusive"


def test_more_trials_of_the_same_tasks_leave_the_p_value_unchanged() -> None:
    once = compare(*up(6), *level_with(3), *down(1))
    twice = compare(*up(6, repeats=2), *level_with(3, repeats=2), *down(1, repeats=2))

    assert twice["tasks"][0]["baseline"] == {"passed": 2, "scored": 4, "pass_rate": 0.5}
    assert twice["main_tasks"]["tasks"] == 10
    assert twice["main_tasks"]["p_value"] == once["main_tasks"]["p_value"] == 0.125


def test_arrangements_that_tie_on_paper_are_counted_as_ties() -> None:
    main = compare(
        task("a", "fffff", "pffff"),
        task("b", "fffff", "ppfff"),
        task("c", "fffff", "pppff"),
        task("d", "pppff", "fffff"),
    )["main_tasks"]

    # In fifths the differences are 1, 2, 3 and -3, and their sum is 3. With the two threes alike
    # every arrangement is as far from zero (2 x 4), and with them unlike only those with the 1 and
    # the 2 alike are (2 x 2): 12 / 16. As decimals 0.2 + 0.4 is a little more than 0.6.
    assert main["p_value"] == 0.75


def test_twenty_tasks_are_tested_with_every_arrangement() -> None:
    result = compare(*up(20))

    assert result["main_tasks"]["p_value"] == 2 / 2**20
    assert result["method"] == {
        "test": "paired_permutation",
        "arrangements": 1_048_576,
        "every_arrangement": True,
        "resamples": 10_000,
        "seed": 2208,
    }


def test_more_than_twenty_tasks_are_tested_with_random_arrangements_and_the_observed_one() -> None:
    result = compare(*up(40))

    # All signs alike come up 2 times in 2^40, so none of 10,000 random arrangements is as far from
    # zero. The observed one still counts: (0 + 1) / (10,000 + 1).
    assert result["main_tasks"]["p_value"] == 1 / 10_001
    assert result["method"]["arrangements"] == 10_000
    assert result["method"]["every_arrangement"] is False


def test_random_arrangements_come_close_to_the_share_of_all_arrangements() -> None:
    main = compare(*up(6), *level_with(23), *down(1))["main_tasks"]

    # Zeros change no sum, so all arrangements would again give 16 / 128 = 0.125. The standard error
    # of a share of 10,000 is sqrt(0.125 x 0.875 / 10,000) = 0.0033, and four of them are 0.0132.
    assert 0.1118 < main["p_value"] < 0.1382


def test_95_against_99_percent_reads_as_4_points_and_five_times_fewer_failures() -> None:
    # Ten main tasks of ten trials: 5 of 100 fail before and 1 of 100 after.
    main = compare(
        *[task(f"steadier-{n}", "p" * 9 + "f", "p" * 10) for n in range(4)],
        task("still-failing", "p" * 9 + "f", "p" * 9 + "f"),
        *[task(f"steady-{n}", "p" * 10, "p" * 10) for n in range(5)],
    )["main_tasks"]

    assert main["baseline_pass_rate"] == pytest.approx(0.95)
    assert main["config_pass_rate"] == pytest.approx(0.99)
    assert main["points"] == pytest.approx(4)
    assert main["failed_trials"] == {
        "baseline": {"failed": 5, "scored": 100},
        "config": {"failed": 1, "scored": 100},
        "ratio": 5,
    }


def test_a_config_with_no_failed_trial_has_no_ratio_of_failures() -> None:
    main = compare(*up(10))["main_tasks"]

    assert main["failed_trials"] == {
        "baseline": {"failed": 10, "scored": 20},
        "config": {"failed": 0, "scored": 20},
        "ratio": None,
    }


def test_the_headline_gives_every_task_the_same_weight() -> None:
    main = compare(task("few", "ff", "pp"), task("many", "p" * 10, "p" * 10))["main_tasks"]

    # (1 + 0) / 2. Counting trials instead of tasks would give 2 / 12.
    assert main["difference"] == 0.5


def test_the_other_tasks_are_one_line_apart_from_the_verdict() -> None:
    others = [task("tag-file", "pp", "pf", main=False), task("due-date", "pf", "pf", main=False)]
    result = compare(*up(10), *others)

    # Baseline (1 + 0.5) / 2 = 0.75, config (0.5 + 0.5) / 2 = 0.5.
    assert result["other_tasks"] == {
        "tasks": 2,
        "baseline_pass_rate": 0.75,
        "config_pass_rate": 0.5,
        "difference": -0.25,
    }
    alone = compare(*up(10))
    assert result["main_tasks"] == alone["main_tasks"]
    assert alone["other_tasks"] is None


def test_with_no_main_task_left_there_is_no_headline_and_no_verdict() -> None:
    result = compare(task("half-scored", "pp", "pn"), task("tag-file", "pp", "pp", main=False))

    assert result["main_tasks"] is None
    assert result["other_tasks"]["tasks"] == 1
    assert [task["task"] for task in result["left_out"]] == ["half-scored"]
    assert result["method"]["arrangements"] == 0


def interval(*tasks: dict[str, Any], level: float = 0.95, seed: int = 2208) -> dict[str, Any]:
    return compare(*tasks, level=level, seed=seed)["main_tasks"]["interval"]


# In each example below the difference of a resample is a count of 10 even chances, divided by 10.
# Of the 2^10 = 1,024 outcomes, 1 has a count of 0, 10 a count of 1 and 45 a count of 2:
#   at most 0: 0.0010    at most 1: 11 / 1,024 = 0.0107    at most 2: 56 / 1,024 = 0.0547
# and the same from the top. A 95% interval leaves out 0.025 on each side, so its limits are the
# counts 2 and 8. A 99% interval leaves out 0.005, so its limits are 1 and 9.
LIMITS = [
    pytest.param(0.95, 0.2, 0.8, id="95%"),
    pytest.param(0.99, 0.1, 0.9, id="99%"),
]


@pytest.mark.parametrize(("level", "low", "high"), LIMITS)
def test_the_interval_resamples_tasks(level: float, low: float, high: float) -> None:
    # Each task gives the same pass rates whichever of its trials are drawn, so only the choice of
    # tasks varies: each of the 10 drawn is one of the five at +1 or of the five at 0.
    tasks = [
        *[task(f"changed-{n}", "ff", "pp") for n in range(5)],
        *[task(f"same-{n}", "pp", "pp") for n in range(5)],
    ]

    assert interval(*tasks, level=level) == {
        "level": level,
        "low": pytest.approx(low),
        "high": pytest.approx(high),
    }


@pytest.mark.parametrize(("level", "low", "high"), LIMITS)
@pytest.mark.parametrize(
    ("baseline", "config"),
    [
        pytest.param("pf" * 5, "p" * 10, id="of the baseline"),
        pytest.param("f" * 10, "pf" * 5, id="of the config"),
        pytest.param("f" * 10 + "n" * 5, "pf" * 5 + "n" * 5, id="that were scored"),
    ],
)
def test_the_interval_resamples_the_trials_within_a_task(
    baseline: str, config: str, level: float, low: float, high: float
) -> None:
    # With one task only its trials vary: each of the 10 drawn on the side at 50% passes or fails.
    assert interval(task("only", baseline, config), level=level) == {
        "level": level,
        "low": pytest.approx(low),
        "high": pytest.approx(high),
    }


def test_the_same_request_with_the_same_seed_gives_the_same_result() -> None:
    tasks = [
        task(f"task-{n}", "pfpff"[n % 5 :] + "ppf", "ppfpp"[n % 3 :] + "pfp") for n in range(30)
    ]

    assert compare(*tasks, seed=7) == compare(*tasks, seed=7)
    assert interval(*tasks, seed=7) != interval(*tasks, seed=8)


def test_when_no_task_differs_the_limits_are_3_divided_by_the_number_of_tasks() -> None:
    # Resampling 32 tasks that all passed would give 0 to 0. 3 / 32 = 0.09375.
    main = compare(*[task(f"same-{n}", "ppppp", "ppppp") for n in range(32)])["main_tasks"]

    assert main["interval"] == {"level": 0.95, "low": -0.09375, "high": 0.09375}
    assert main["p_value"] == 1
    assert main["verdict"] == "inconclusive"
    assert main["largest_hidden_gap"] == 0.09375


def test_no_limit_is_wider_than_a_difference_can_be() -> None:
    # 3 / 2 tasks would be 150 points.
    assert interval(*level_with(2)) == {"level": 0.95, "low": -1, "high": 1}


def test_inconclusive_carries_the_largest_gap_the_interval_still_allows() -> None:
    gained = [task(f"gained-{n}", "ff", "pp") for n in range(5)]
    lost = [task(f"lost-{n}", "pp", "ff") for n in range(5)]
    same = [task(f"same-{n}", "pp", "pp") for n in range(5)]

    # The interval is 0.2 to 0.8, as above. Five signs alike come up 2 times in 32, so p = 0.0625.
    better_so_far = compare(*gained, *same)["main_tasks"]
    assert better_so_far["verdict"] == "inconclusive"
    assert better_so_far["largest_hidden_gap"] == pytest.approx(0.8)

    # The same the other way round: -0.8 to -0.2. The gap is a size, whichever way it goes.
    worse_so_far = compare(*lost, *same)["main_tasks"]
    assert worse_so_far["verdict"] == "inconclusive"
    assert worse_so_far["largest_hidden_gap"] == pytest.approx(0.8)


def test_a_verdict_of_better_or_worse_hides_no_gap() -> None:
    assert compare(*up(10))["main_tasks"]["largest_hidden_gap"] is None
    assert compare(*down(10))["main_tasks"]["largest_hidden_gap"] is None


def test_a_task_named_twice_is_refused() -> None:
    request = {"tasks": [*up(2), *up(1)], "level": 0.95, "seed": 0}
    response = TestClient(app).post("/compare", json=request)

    # Its second set of trials would count as one more task.
    assert response.status_code == 422, response.text
    assert [fault["loc"] for fault in response.json()["detail"]] == [["body", "tasks", 2, "task"]]


def test_a_request_with_a_field_at_fault_is_refused() -> None:
    request = {"tasks": up(1), "level": 95, "seed": 0}
    response = TestClient(app).post("/compare", json=request)

    assert response.status_code == 422
    assert [fault["loc"] for fault in response.json()["detail"]] == [["body", "level"]]
