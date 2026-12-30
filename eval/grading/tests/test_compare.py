from typing import Any

import pytest
from fastapi.testclient import TestClient

from grading.app import app

RESULTS = {"p": "passed", "f": "failed", "a": "awaiting_diagnosis", "n": "not_scored"}

# What the platform sends when nobody changed the analysis settings.
DEFAULTS: dict[str, Any] = {
    "level": 0.95,
    "minimum_difference": None,
    "maximum_unscored": 0.05,
    "exploratory": False,
    "awaiting_diagnosis": "count_as_failures",
    "cancelled": False,
    "seed": 2208,
}


def trials(letters: str) -> list[dict[str, Any]]:
    """Trials that all cost and took the same: no verdict depends on it."""
    used = {"cost_usd": 0.01, "duration_ms": 60_000, "tokens": 50_000}
    return [{"result": RESULTS[letter], **used} for letter in letters]


def task(name: str, baseline: str, *configs: str, main: bool = True) -> dict[str, Any]:
    """A task and its trials, one letter each: p passed, f failed, a awaiting diagnosis, n not
    scored. The configs compared with the baseline are config-1, config-2 and so on."""
    return {
        "task": name,
        "main": main,
        "groups": [],
        "baseline": trials(baseline),
        "configs": [
            {"config": f"config-{number}", "trials": trials(letters)}
            for number, letters in enumerate(configs, start=1)
        ],
    }


def experiment(*tasks: dict[str, Any], **settings: object) -> dict[str, Any]:
    """The request that compares every config of these tasks with the baseline."""
    return {
        "baseline": "baseline",
        "comparisons": [
            {"config": side["config"], "planned_groups": []} for side in tasks[0]["configs"]
        ],
        "tasks": tasks,
        **DEFAULTS,
        **settings,
    }


def answer(request: dict[str, Any]) -> dict[str, Any]:
    response = TestClient(app).post("/compare", json=request)
    assert response.status_code == 200, response.text
    return response.json()


def compare(*tasks: dict[str, Any], **settings: object) -> dict[str, Any]:
    """The only comparison of an experiment with one config beside the baseline."""
    [comparison] = answer(experiment(*tasks, **settings))["comparisons"]
    return comparison


def test_a_pass_rate_is_passed_trials_divided_by_scored_trials() -> None:
    result = compare(task("refund-limit", "pfffn", "ppfpn"))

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


def test_five_repetitions_of_three_profile_choices_still_count_as_one_task() -> None:
    refund = task("Apply a changed refund limit", "pfffn", "ppppp", "pppfn")
    # Profiles are part of the config identity. Only the outcomes enter the calculation.
    shop, analyst = refund["configs"]
    shop["config"], analyst["config"] = "shop-assistant-v1", "file-analyst-v1"
    result = answer(experiment(refund, baseline="no-profile", maximum_unscored=0.2))
    assert result["method"]["comparisons"] == 2
    shop_result, analyst_result = result["comparisons"]
    assert shop_result["tasks"][0]["difference"] == 0.75
    assert analyst_result["tasks"][0]["difference"] == 0.5
    for comparison in result["comparisons"]:
        assert comparison["main_tasks"]["tasks"] == 1
        assert comparison["verdict"] == "no_verdict"
        [rule] = comparison["stopped_by"]
        assert rule["rule"] == "too_few_main_tasks"
        assert rule["needed"] == 10


def test_a_task_with_half_or_fewer_of_its_trials_scored_in_one_config_is_left_out_of_both() -> None:
    result = compare(
        # Two of four scored is half, which is not more than half.
        task("half-scored", "pppp", "ppnn"),
        # Three of five scored is more than half.
        task("mostly-scored", "ppfnn", "ppppp"),
        task("none-scored", "nnnn", "pppp", main=False),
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
    result = compare(*up(6), *level_with(3), *down(1))
    main = result["main_tasks"]

    # The mean is (6 x 0.5 + 3 x 0 - 0.5) / 10 = +0.25. The three zeros have no sign to flip, which
    # leaves 2^7 = 128 arrangements of the other seven. A sum as far from zero as 2.5 takes seven
    # signs alike (2 ways) or six of seven alike (2 x 7 = 14 ways): 16 / 128 = 0.125.
    assert main["tasks"] == 10
    assert main["difference"] == 0.25
    assert main["points"] == 25
    assert main["p_value"] == 0.125
    assert result["verdict"] == "inconclusive"
    assert result["stopped_by"] == []


def test_ten_tasks_that_all_got_better_are_better() -> None:
    result = compare(*up(10))
    main = result["main_tasks"]

    # Only all signs up and all signs down are as far from zero: 2 / 1024.
    assert main["difference"] == 0.5
    assert main["p_value"] == 2 / 1024
    assert result["verdict"] == "better"


def test_ten_tasks_that_all_got_worse_are_worse() -> None:
    result = compare(*down(10))
    main = result["main_tasks"]

    assert main["difference"] == -0.5
    assert main["p_value"] == 2 / 1024
    assert result["verdict"] == "worse"


def test_the_level_asked_for_sets_the_bar_for_a_verdict() -> None:
    # The p-value is 2 / 1024 = 0.00195: below 1 - 0.99 and above 1 - 0.999.
    assert compare(*up(10), level=0.99)["verdict"] == "better"
    assert compare(*up(10), level=0.999)["verdict"] == "inconclusive"


def test_more_trials_of_the_same_tasks_leave_the_p_value_unchanged() -> None:
    once = compare(*up(6), *level_with(3), *down(1))
    twice = compare(*up(6, repeats=2), *level_with(3, repeats=2), *down(1, repeats=2))

    assert twice["tasks"][-1]["baseline"] == {"passed": 2, "scored": 4, "pass_rate": 0.5}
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
    main = compare(*up(20))["main_tasks"]

    assert main["p_value"] == 2 / 2**20
    assert main["arrangements"] == 1_048_576
    assert main["every_arrangement"] is True


def test_more_than_twenty_tasks_are_tested_with_random_arrangements_and_the_observed_one() -> None:
    main = compare(*up(40))["main_tasks"]

    # All signs alike come up 2 times in 2^40, so none of 10,000 random arrangements is as far from
    # zero. The observed one still counts: (0 + 1) / (10,000 + 1).
    assert main["p_value"] == 1 / 10_001
    assert main["arrangements"] == 10_000
    assert main["every_arrangement"] is False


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
    result = compare(*up(10))
    main = result["main_tasks"]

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
    assert result["verdict"] == "no_verdict"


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
    result = compare(*[task(f"same-{n}", "ppppp", "ppppp") for n in range(32)])
    main = result["main_tasks"]

    assert main["interval"] == {"level": 0.95, "low": -0.09375, "high": 0.09375}
    assert main["p_value"] == 1
    assert result["verdict"] == "inconclusive"
    assert main["largest_hidden_gap"] == 0.09375


def test_no_limit_is_wider_than_a_difference_can_be() -> None:
    # 3 / 2 tasks would be 150 points.
    assert interval(*level_with(2)) == {"level": 0.95, "low": -1, "high": 1}


def test_inconclusive_carries_the_largest_gap_the_interval_still_allows() -> None:
    gained = [task(f"gained-{n}", "ff", "pp") for n in range(5)]
    lost = [task(f"lost-{n}", "pp", "ff") for n in range(5)]
    same = [task(f"same-{n}", "pp", "pp") for n in range(5)]

    # The interval is 0.2 to 0.8, as above. Five signs alike come up 2 times in 32, so p = 0.0625.
    better_so_far = compare(*gained, *same)
    assert better_so_far["verdict"] == "inconclusive"
    assert better_so_far["main_tasks"]["largest_hidden_gap"] == pytest.approx(0.8)

    # The same the other way round: -0.8 to -0.2. The gap is a size, whichever way it goes.
    worse_so_far = compare(*lost, *same)
    assert worse_so_far["verdict"] == "inconclusive"
    assert worse_so_far["main_tasks"]["largest_hidden_gap"] == pytest.approx(0.8)


def test_a_verdict_of_better_or_worse_hides_no_gap() -> None:
    assert compare(*up(10))["main_tasks"]["largest_hidden_gap"] is None
    assert compare(*down(10))["main_tasks"]["largest_hidden_gap"] is None


# Ten tasks, and how each of three configs changes them:
#   config-1  all ten at +1. Only all signs alike are as far from zero: 2 / 1,024 = 0.00195.
#   config-2  eight at +0.5, one at -0.5 and one at +1, with a sum of 4.5. As far from zero on this
#             side are the arrangements with no minus, or with one on any of the nine halves: 10.
#             With the other side 20 / 1,024 = 0.0195.
#   config-3  eight at +0.5, one at -0.5 and one at 0. The zero leaves 2^9 = 512 arrangements, and
#             again 1 + 9 on each side: 20 / 512 = 0.0391.
THREE_CONFIGS = [
    *[task(f"task-{n}", "ff", "pp", "pf", "pf") for n in range(8)],
    task("task-8", "pf", "pp", "ff", "ff"),
    task("task-9", "ff", "pp", "pp", "ff"),
]


def test_several_comparisons_are_corrected_with_the_holm_method() -> None:
    result = answer(experiment(*THREE_CONFIGS))
    main = [comparison["main_tasks"] for comparison in result["comparisons"]]

    assert [comparison["config"] for comparison in result["comparisons"]] == [
        "config-1",
        "config-2",
        "config-3",
    ]
    assert [figures["p_value"] for figures in main] == [2 / 1024, 20 / 1024, 40 / 1024]
    # 3 x 0.00195 = 0.00586, 2 x 0.0195 = 0.0391 and 1 x 0.0391.
    assert [round(figures["corrected_p_value"], 5) for figures in main] == [
        0.00586,
        0.03906,
        0.03906,
    ]
    assert result["method"] == {
        "test": "paired_permutation",
        "correction": "holm",
        "comparisons": 3,
        "resamples": 10_000,
        "seed": 2208,
    }


def test_each_interval_has_the_level_of_its_holm_step() -> None:
    comparisons = answer(experiment(*THREE_CONFIGS))["comparisons"]

    # The strictest step first: 1 - 0.05 / 3, 1 - 0.05 / 2 and 1 - 0.05 / 1.
    levels = [comparison["main_tasks"]["interval"]["level"] for comparison in comparisons]
    assert levels == pytest.approx([0.983333, 0.975, 0.95], abs=1e-6)


def test_the_limits_of_an_interval_are_those_of_its_level() -> None:
    # config-1 is five tasks at +1 and five at 0, whose limits at 95% and 99% are worked out above.
    # Four more configs with a larger p-value put it on the strictest of five steps, which is
    # 1 - 0.05 / 5 = 0.99.
    tasks = [
        *[task(f"changed-{n}", "ff", "pp", *["ff"] * 4) for n in range(5)],
        *[task(f"same-{n}", "pp", "pp", *["pp"] * 4) for n in range(5)],
    ]
    first = answer(experiment(*tasks))["comparisons"][0]

    assert first["main_tasks"]["interval"] == {
        "level": pytest.approx(0.99),
        "low": pytest.approx(0.1),
        "high": pytest.approx(0.9),
    }


def test_a_corrected_p_value_is_never_below_that_of_a_smaller_p_value() -> None:
    # config-1 is nine tasks at +1 and one at -1: 2 x (1 + 10) = 22 of 1,024. config-2 is the same
    # without one of the nine: 2 x (1 + 9) = 20 of 512, which is 40 of 1,024.
    tasks = [
        *[task(f"up-{n}", "ff", "pp", "pp") for n in range(8)],
        task("up-8", "ff", "pp", "ff"),
        task("down", "pp", "ff", "ff"),
    ]
    main = [comparison["main_tasks"] for comparison in answer(experiment(*tasks))["comparisons"]]

    assert [figures["p_value"] for figures in main] == [22 / 1024, 40 / 1024]
    # 2 x 22 = 44, and 1 x 40 is raised to it.
    assert [figures["corrected_p_value"] for figures in main] == [44 / 1024, 44 / 1024]


def test_the_corrected_p_value_decides_the_verdict() -> None:
    # config-1 is 22 of 1,024 = 0.021, as above, and the two that change nothing have 1. Alone it is
    # below 0.05. As the smallest of three it is 0.064, and the raw one would still be below 0.05.
    alone = [*[task(f"up-{n}", "ff", "pp") for n in range(9)], task("down", "pp", "ff")]
    among_three = [
        *[task(f"up-{n}", "ff", "pp", "ff", "ff") for n in range(9)],
        task("down", "pp", "ff", "pp", "pp"),
    ]

    assert compare(*alone)["verdict"] == "better"
    first = answer(experiment(*among_three))["comparisons"][0]
    assert first["main_tasks"]["corrected_p_value"] == 66 / 1024
    assert first["verdict"] == "inconclusive"


def test_nine_main_tasks_get_no_verdict() -> None:
    result = compare(*up(9), task("tag-file", "pp", "pp", main=False))

    # The figures are there all the same. 2 / 512 would have been Better.
    assert result["main_tasks"]["p_value"] == 2 / 512
    assert result["verdict"] == "no_verdict"
    assert result["stopped_by"] == [
        {
            "rule": "too_few_main_tasks",
            "main_tasks": 9,
            "needed": 10,
            "fix": "Compare at least 10 main tasks.",
        }
    ]


def test_six_tasks_could_never_pass_the_strictest_step_of_three_comparisons() -> None:
    main = compare(*up(6))["main_tasks"]

    # All six alike is as far from zero as six can be: 2 of 2^6 = 64 arrangements, or 0.031. The
    # smallest of three p-values has to be below 0.05 / 3 = 0.017.
    assert main["p_value"] == 2 / 64
    assert main["p_value"] > 0.05 / 3


def test_a_main_task_left_out_is_not_one_of_the_ten() -> None:
    # Two of the config's 58 trials are not scored, which is within the 5% allowed.
    result = compare(*up(9, repeats=3), task("half-scored", "pppp", "ppnn"))

    assert result["stopped_by"] == [
        {
            "rule": "too_few_main_tasks",
            "main_tasks": 9,
            "needed": 10,
            "fix": "Compare at least 10 main tasks. 1 more had too few scored trials. "
            "Run the trials that were not scored again.",
        }
    ]


def stopped_by(comparison: dict[str, Any]) -> list[str]:
    assert comparison["verdict"] == "no_verdict"
    return [rule["rule"] for rule in comparison["stopped_by"]]


def test_too_many_trials_not_scored_stop_the_verdict() -> None:
    # Six of the config's 100 trials are not scored, one on each of six tasks.
    tasks = [
        *[task(f"one-missing-{n}", "f" * 10, "p" * 9 + "n") for n in range(6)],
        *[task(f"all-scored-{n}", "f" * 10, "p" * 10) for n in range(4)],
    ]
    result = compare(*tasks)

    assert result["verdict"] == "no_verdict"
    assert result["stopped_by"] == [
        {
            "rule": "too_many_unscored",
            "config": "config-1",
            "unscored": 6,
            "trials": 100,
            "share": 0.06,
            "maximum": 0.05,
            "fix": "At most 5% may be missing. Run the trials that were not scored again.",
        }
    ]
    # With the missing ones as failures six tasks are at +0.9 and four at +1: still 2 / 1,024.
    assert compare(*tasks, maximum_unscored=0.1)["verdict"] == "better"


def test_too_many_trials_of_the_baseline_not_scored_stop_the_verdict_too() -> None:
    result = compare(
        *[task(f"one-missing-{n}", "f" * 9 + "n", "p" * 10) for n in range(6)],
        *[task(f"all-scored-{n}", "f" * 10, "p" * 10) for n in range(4)],
    )

    assert stopped_by(result) == ["too_many_unscored"]
    assert result["stopped_by"][0]["config"] == "baseline"


def test_exactly_the_maximum_share_not_scored_does_not_stop_the_verdict() -> None:
    result = compare(
        *[task(f"one-missing-{n}", "f" * 10, "p" * 9 + "n") for n in range(5)],
        *[task(f"all-scored-{n}", "f" * 10, "p" * 10) for n in range(5)],
    )

    assert result["verdict"] == "better"


# The baseline passes 19 of 20 trials on every task, which is 0.95. The config passes every scored
# trial, so all ten tasks are at +0.05 and p = 2 / 1,024: Better. On five tasks one of its trials is
# not scored. As a failure it makes 19 of 20 there too, five tasks at 0, and p = 2 / 32 = 0.0625:
# Inconclusive. Five of its 200 trials are missing, 2.5%, which is within the maximum.
FLIPS = [
    *[task(f"one-missing-{n}", "p" * 19 + "f", "p" * 19 + "n") for n in range(5)],
    *[task(f"all-scored-{n}", "p" * 19 + "f", "p" * 20) for n in range(5)],
]


def test_a_verdict_that_would_flip_if_the_missing_trials_were_failures_is_no_verdict() -> None:
    result = compare(*FLIPS)

    assert result["main_tasks"]["p_value"] == 2 / 1024
    assert result["verdict"] == "no_verdict"
    assert result["stopped_by"] == [
        {
            "rule": "flips_if_missing_failed",
            "verdict": "better",
            "verdict_if_failed": "inconclusive",
            "fix": "Run the trials that were not scored again.",
        }
    ]


def test_missing_trials_of_one_config_can_flip_the_verdict_on_another() -> None:
    # config-2 is the one above: 2 / 1,024, or 0.0625 with its missing trials as failures. config-1
    # has every trial scored, with eight tasks up, one down and one at 0: 20 / 512 = 0.039. As the
    # larger of the two it is Better. As the smaller it would be 2 x 0.039 = 0.078: Inconclusive.
    up_one, level, down_one = "p" * 20, "p" * 19 + "f", "p" * 18 + "ff"
    first = [*[up_one] * 8, level, down_one]
    second = ["p" * 19 + "n" if n < 5 else "p" * 20 for n in range(10)]
    tasks = [task(f"task-{n}", level, first[n], second[n]) for n in range(10)]
    comparison = answer(experiment(*tasks))["comparisons"][0]

    assert comparison["main_tasks"]["corrected_p_value"] == 20 / 512
    assert stopped_by(comparison) == ["flips_if_missing_failed"]
    assert comparison["stopped_by"][0]["fix"] == "Run the trials that were not scored again."


def test_a_cancelled_experiment_has_figures_and_no_verdict() -> None:
    # Cancelled before the config started on the last task.
    result = compare(*up(10), task("never-started", "pp", ""), cancelled=True)

    assert result["main_tasks"]["difference"] == 0.5
    assert result["left_out"][0]["config"] == {"scored": 0, "trials": 0}
    assert result["verdict"] == "no_verdict"
    assert result["stopped_by"] == [
        {
            "rule": "cancelled",
            "fix": "Run the experiment again: a cancelled one never gets a verdict.",
        }
    ]


def test_same_needs_a_minimum_difference_with_the_whole_interval_inside_it() -> None:
    # No task differs, so the limits are plus and minus 3 / 64 = 0.0469: inside 5 points, and not
    # inside 4.
    tasks = [task(f"same-{n}", "ppppp", "ppppp") for n in range(64)]

    same = compare(*tasks, minimum_difference=0.05)
    assert same["main_tasks"]["interval"] == {"level": 0.95, "low": -0.046875, "high": 0.046875}
    assert same["verdict"] == "same"
    assert same["main_tasks"]["largest_hidden_gap"] is None
    assert compare(*tasks)["verdict"] == "inconclusive"
    assert compare(*tasks, minimum_difference=0.04)["verdict"] == "inconclusive"


def test_a_limit_at_the_minimum_difference_is_not_inside_it() -> None:
    # 3 / 60 = 0.05. A difference of 5 points matters, and the interval still allows one.
    tasks = [task(f"same-{n}", "ppppp", "ppppp") for n in range(60)]

    assert compare(*tasks, minimum_difference=0.05)["verdict"] == "inconclusive"


def test_a_difference_too_small_to_matter_is_same_however_sure_it_is() -> None:
    # Every task is at +0.1 and p = 2 / 1,024. With no minimum difference every difference counts,
    # and with one of 50 points this one is known to be smaller.
    tasks = [task(f"task-{n}", "p" * 9 + "f", "p" * 10) for n in range(10)]

    assert compare(*tasks)["verdict"] == "better"
    assert compare(*tasks, minimum_difference=0.5)["verdict"] == "same"


# Of the config's ten trials on each of ten tasks 8 passed, 1 failed and 1 awaits diagnosis.
AWAITING = [task(f"task-{n}", "p" * 5 + "f" * 5, "p" * 8 + "fa") for n in range(10)]


def test_trials_awaiting_diagnosis_count_as_failures() -> None:
    result = compare(*AWAITING)

    # 8 / 10, against 5 / 10.
    assert result["main_tasks"]["config_pass_rate"] == pytest.approx(0.8)
    assert result["main_tasks"]["failed_trials"]["config"] == {"failed": 20, "scored": 100}
    assert result["verdict"] == "better"


def test_trials_awaiting_diagnosis_that_are_left_out_are_treated_as_not_scored() -> None:
    result = compare(*AWAITING, awaiting_diagnosis="leave_out")

    # 8 / 9, and 10 of 100 trials are missing: more than 5%.
    assert result["main_tasks"]["config_pass_rate"] == pytest.approx(8 / 9)
    assert result["main_tasks"]["failed_trials"]["config"] == {"failed": 10, "scored": 90}
    assert result["verdict"] == "no_verdict"
    assert result["stopped_by"] == [
        {
            "rule": "too_many_unscored",
            "config": "config-1",
            "unscored": 10,
            "trials": 100,
            "share": 0.1,
            "maximum": 0.05,
            "fix": "At most 5% may be missing. "
            "Diagnose the trials that await it, or count them as failures.",
        }
    ]


def test_a_fix_names_both_kinds_of_missing_trials() -> None:
    tasks = [task(f"task-{n}", "f" * 10, "p" * 8 + "na") for n in range(10)]
    [rule] = compare(*tasks, awaiting_diagnosis="leave_out")["stopped_by"]

    assert rule["unscored"] == 20
    assert rule["fix"] == (
        "At most 5% may be missing. Run the trials that were not scored again. "
        "Diagnose the trials that await it, or count them as failures."
    )


SHOP = {"grouping": "agent", "group": "shop-assistant"}
CODE = {"grouping": "agent", "group": "code-helper"}


def grouped(tasks: list[dict[str, Any]], *groups: dict[str, str]) -> list[dict[str, Any]]:
    """The same tasks in these groups, named after the first so that no two groups share a name."""
    return [
        {**each, "task": f"{groups[0]['group']}-{each['task']}", "groups": groups} for each in tasks
    ]


def planned_for(group: dict[str, str], *tasks: dict[str, Any]) -> dict[str, Any]:
    """An experiment whose only config was planned to have a verdict on this group too."""
    planned = [{"config": "config-1", "planned_groups": [group]}]
    return answer(experiment(*tasks, comparisons=planned))


def test_two_agents_with_eight_main_tasks_have_figures_and_no_verdict() -> None:
    result = compare(
        *grouped(up(8), SHOP),
        *grouped(level_with(8), CODE),
        *grouped([task("tag-file", "pp", "pf", main=False)], CODE),
    )

    # The eight at 0 change nothing: 2 / 2^8 over both agents.
    assert result["verdict"] == "better"
    shop, code = result["groups"]
    assert (shop["grouping"], shop["group"]) == ("agent", "shop-assistant")
    assert (code["grouping"], code["group"]) == ("agent", "code-helper")
    assert shop["main_tasks"]["tasks"] == code["main_tasks"]["tasks"] == 8
    assert shop["main_tasks"]["difference"] == 0.5
    assert code["main_tasks"]["difference"] == 0
    assert shop["other_tasks"] is None
    assert code["other_tasks"]["difference"] == -0.5
    for group in (shop, code):
        assert stopped_by(group) == ["too_few_main_tasks", "not_planned"]
        assert group["stopped_by"][0]["main_tasks"] == 8


def test_the_config_whose_pass_rate_varies_most_across_the_agents_is_named() -> None:
    # Mean pass rates on the shop's and the code helper's tasks:
    #   baseline 0.5 and 0.5, config-1 1 and 0.5, config-2 0.5 and (4 x 1 + 4 x 0.5) / 8 = 0.75.
    tasks = [
        *grouped([task(f"{n}", "pf", "pp", "pf") for n in range(8)], SHOP),
        *grouped([task(f"{n}", "pf", "pf", "pp" if n < 4 else "pf") for n in range(8)], CODE),
    ]

    assert answer(experiment(*tasks))["variations"] == [
        {
            "grouping": "agent",
            "config": "config-1",
            "highest": {"group": "shop-assistant", "pass_rate": 1},
            "lowest": {"group": "code-helper", "pass_rate": 0.5},
            "difference": 0.5,
        }
    ]


def test_the_baseline_can_be_the_one_that_varies_most() -> None:
    tasks = [*grouped([task("a", "pp", "pp")], SHOP), *grouped([task("b", "ff", "pp")], CODE)]
    [variation] = answer(experiment(*tasks))["variations"]

    assert variation["config"] == "baseline"


def test_no_config_is_named_when_none_varies_across_the_groups() -> None:
    same_on_both = [*grouped(up(2), SHOP), *grouped(up(2), CODE)]

    assert answer(experiment(*same_on_both))["variations"] == []
    assert answer(experiment(*grouped(up(2), SHOP)))["variations"] == []


def test_an_agent_with_a_planned_verdict_gets_one_and_the_correction_counts_it() -> None:
    result = planned_for(SHOP, *grouped(up(12), SHOP), *grouped(level_with(6) + down(2), CODE))
    [comparison] = result["comparisons"]
    shop, code = comparison["groups"]

    assert result["method"]["comparisons"] == 2
    # The shop's twelve at +0.5: 2 / 4,096, the smaller of the two, so 2 x that at 1 - 0.05 / 2.
    assert shop["main_tasks"]["p_value"] == 2 / 4096
    assert shop["main_tasks"]["corrected_p_value"] == 4 / 4096
    assert shop["main_tasks"]["interval"]["level"] == pytest.approx(0.975)
    assert shop["verdict"] == "better"
    assert shop["stopped_by"] == []
    # All tasks: twelve up and two down are 14 alike in size. At most two minus signs come up in
    # 1 + 14 + 91 = 106 of 16,384 arrangements, and as many at the other end.
    assert comparison["main_tasks"]["p_value"] == 212 / 16384
    assert comparison["main_tasks"]["interval"]["level"] == pytest.approx(0.95)
    assert comparison["verdict"] == "better"
    assert stopped_by(code) == ["too_few_main_tasks", "not_planned"]


def test_an_agent_with_enough_main_tasks_gets_no_verdict_that_was_not_planned() -> None:
    result = answer(experiment(*grouped(up(12), SHOP)))
    [shop] = result["comparisons"][0]["groups"]

    assert result["method"]["comparisons"] == 1
    assert shop["verdict"] == "no_verdict"
    assert shop["stopped_by"] == [
        {
            "rule": "not_planned",
            "fix": "Plan a verdict for this group in a new experiment, before it runs.",
        }
    ]
    # No correction counts it, so it has the level asked for and no corrected p-value.
    assert shop["main_tasks"]["p_value"] == 2 / 4096
    assert shop["main_tasks"]["corrected_p_value"] is None
    assert shop["main_tasks"]["interval"]["level"] == 0.95


def test_a_planned_verdict_that_a_rule_stops_still_counts_in_the_correction() -> None:
    result = planned_for(SHOP, *grouped(up(8), SHOP), *grouped(up(4), CODE))

    assert result["method"]["comparisons"] == 2
    assert stopped_by(result["comparisons"][0]["groups"][0]) == ["too_few_main_tasks"]


def test_the_rules_look_at_the_trials_of_the_group() -> None:
    # Two of the config's trials are missing, both among the 8 x 2 + 2 x 4 = 24 of the shop. That is
    # 8% there, and 3% of all 24 + 40 = 64.
    missing = [task(f"missing-{n}", "ffff", "pppn") for n in range(2)]
    result = planned_for(SHOP, *grouped(up(10, repeats=2), CODE), *grouped(up(8) + missing, SHOP))
    [comparison] = result["comparisons"]

    assert comparison["verdict"] == "better"
    assert stopped_by(comparison["groups"][1]) == ["too_many_unscored"]


def test_a_task_can_be_in_several_groups_of_several_groupings() -> None:
    memory = {"grouping": "measures", "group": "memory"}
    skill = {"grouping": "measures", "group": "skill"}
    result = compare(*grouped(up(1), SHOP, memory, skill), *grouped(down(1), CODE, skill))

    figures = {
        (group["grouping"], group["group"]): (
            group["main_tasks"]["tasks"],
            group["main_tasks"]["difference"],
        )
        for group in result["groups"]
    }
    assert figures == {
        ("agent", "shop-assistant"): (1, 0.5),
        ("measures", "memory"): (1, 0.5),
        ("measures", "skill"): (2, 0),
        ("agent", "code-helper"): (1, -0.5),
    }


def test_the_tasks_are_sorted_by_their_change_the_largest_drop_first() -> None:
    result = compare(
        task("same", "pf", "pf"),
        task("up", "ff", "pf"),
        task("other-down", "pp", "pf", main=False),
        # 3/5 - 2/5 and 4/5 - 3/5 are equal on paper, and differ in their last digits.
        task("down-first", "pppff", "ppfff"),
        task("down-second", "ppppf", "pppff"),
        task("gone", "pp", "ff"),
    )

    names = [task["task"] for task in result["tasks"]]
    assert names == ["gone", "other-down", "down-first", "down-second", "same", "up"]


def test_an_exploratory_pair_has_its_figures_and_no_verdict() -> None:
    planned = compare(*up(12))
    result = answer(experiment(*up(12), exploratory=True))
    [pair] = result["comparisons"]

    assert planned["verdict"] == "better"
    assert pair["verdict"] == "no_verdict"
    assert pair["stopped_by"] == [
        {
            "rule": "not_planned",
            "fix": "Plan this comparison in a new experiment, before it runs.",
        }
    ]
    assert result["method"]["comparisons"] == 0
    assert pair["tasks"] == planned["tasks"]
    # With no correction the interval has the level asked for, as with one planned comparison.
    corrected = {**planned["main_tasks"], "corrected_p_value": None}
    assert pair["main_tasks"] == corrected
    assert answer(experiment(*up(12), exploratory=True)) == result


def faults(request: dict[str, Any]) -> list[list[str | int]]:
    response = TestClient(app).post("/compare", json=request)
    assert response.status_code == 422, response.text
    return [fault["loc"] for fault in response.json()["detail"]]


def test_a_task_named_twice_is_refused() -> None:
    # Its second set of trials would count as one more task.
    assert faults(experiment(*up(2), *up(1))) == [["body", "tasks", 2, "task"]]


def test_a_comparison_planned_twice_is_refused() -> None:
    # Each would count in the correction.
    twice = experiment(*up(10))
    twice["comparisons"] *= 2
    assert faults(twice) == [["body", "comparisons", 1, "config"]]


def test_the_baseline_is_not_compared_with_itself() -> None:
    request = experiment(*up(10), baseline="config-1")
    assert faults(request) == [["body", "comparisons", 0, "config"]]


def test_a_verdict_planned_for_a_group_must_name_a_group_of_the_tasks_once() -> None:
    def planned(*groups: dict[str, str]) -> dict[str, Any]:
        comparisons = [{"config": "config-1", "planned_groups": groups}]
        return experiment(*grouped(up(12), SHOP), comparisons=comparisons)

    at = ["body", "comparisons", 0, "planned_groups"]
    assert faults(planned(CODE)) == [[*at, 0]]
    assert faults(planned(SHOP, SHOP)) == [[*at, 1]]


@pytest.mark.parametrize("named", [[], ["config-2"], ["config-1", "config-1"]])
def test_every_task_needs_the_trials_of_every_config_compared(named: list[str]) -> None:
    request = experiment(*up(2))
    request["tasks"][1]["configs"] = [{"config": each, "trials": trials("pp")} for each in named]
    assert faults(request) == [["body", "tasks", 1, "configs"]]


def test_a_config_with_no_trials_on_a_task_is_refused_unless_the_experiment_was_cancelled() -> None:
    tasks = [*up(9), task("no-baseline", "", "pp"), task("no-config", "pp", "")]
    assert faults(experiment(*tasks)) == [
        ["body", "tasks", 9, "baseline"],
        ["body", "tasks", 10, "configs", 0, "trials"],
    ]


def test_a_request_with_a_field_at_fault_is_refused() -> None:
    assert faults(experiment(*up(1), level=95)) == [["body", "level"]]


def test_an_exploratory_pair_cannot_have_a_verdict_planned_for_a_group() -> None:
    planned = [{"config": "config-1", "planned_groups": [SHOP]}]
    request = experiment(*grouped(up(12), SHOP), comparisons=planned, exploratory=True)
    assert faults(request) == [["body", "comparisons", 0, "planned_groups"]]


@pytest.mark.parametrize("side", ["baseline", "config-1"])
def test_shared_memory_prevents_a_verdict(side: str) -> None:
    result = compare(*up(10), shared_memory=[side])
    assert result["verdict"] == "no_verdict"
    assert [rule["rule"] for rule in result["stopped_by"]] == ["shared_memory"]


def test_three_pairs_share_three_runs_and_one_holm_correction() -> None:
    request = experiment(*(task(str(i), "ff", "pf", "pp") for i in range(10)))
    request["comparisons"].append(
        {"reference": "config-1", "config": "config-2", "planned_groups": []}
    )
    result = answer(request)
    assert [side["config"] for side in result["configs"]] == ["baseline", "config-1", "config-2"]
    assert result["method"]["comparisons"] == 3
    assert [
        (c["reference"], c["config"], c["main_tasks"]["points"]) for c in result["comparisons"]
    ] == [
        ("baseline", "config-1", 50),
        ("baseline", "config-2", 100),
        ("config-1", "config-2", 50),
    ]
    for comparison in result["comparisons"]:
        # All ten signs agree, so 2/1024 each. The first step multiplies by three.
        assert comparison["main_tasks"]["corrected_p_value"] == 6 / 1024
        assert comparison["verdict"] == "better"


def test_stopping_rules_for_an_extra_pair_only_use_its_two_runs() -> None:
    request = experiment(*(task(str(i), "ff", "pa", "pp") for i in range(10)))
    request["comparisons"].append(
        {"reference": "config-1", "config": "config-2", "planned_groups": []}
    )
    request["shared_memory"] = ["baseline"]
    first, second, extra = answer(request)["comparisons"]
    assert first["verdict"] == second["verdict"] == "no_verdict"
    assert extra["verdict"] == "better"
    request["awaiting_diagnosis"] = "leave_out"
    extra = answer(request)["comparisons"][-1]
    assert extra["verdict"] == "no_verdict"
    assert extra["main_tasks"] is None
    few, missing = extra["stopped_by"]
    assert few["rule"] == "too_few_main_tasks"
    assert (missing["rule"], missing["config"], missing["unscored"]) == (
        "too_many_unscored",
        "config-1",
        10,
    )


def test_a_planned_group_uses_its_pairs_reference_and_joins_the_same_correction() -> None:
    tasks = [task(str(i), "ff", "pf", "pp") for i in range(10)]
    for row in tasks:
        row["groups"] = [SHOP]
    request = experiment(*tasks)
    request["comparisons"].append(
        {"reference": "config-1", "config": "config-2", "planned_groups": [SHOP]}
    )
    result = answer(request)
    assert result["method"]["comparisons"] == 4
    first, second, extra = result["comparisons"]
    assert first["groups"][0]["verdict"] == second["groups"][0]["verdict"] == "no_verdict"
    [group] = extra["groups"]
    assert group["main_tasks"]["points"] == 50
    for comparison in (first, second, extra, group):
        assert comparison["main_tasks"]["corrected_p_value"] == 8 / 1024
    request["comparisons"].append(
        {"reference": "config-2", "config": "config-1", "planned_groups": []}
    )
    assert faults(request) == [["body", "comparisons", 3, "config"]]
