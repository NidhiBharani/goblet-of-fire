"""What each config's trials cost and took, which the answer to a comparison carries beside it."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from grading.app import app

SHOP = {"grouping": "agent", "group": "shop-assistant"}
CODE = {"grouping": "agent", "group": "code-helper"}


def trial(result: str, cost: float | None, seconds: int, tokens: int | None) -> dict[str, Any]:
    return {"result": result, "cost_usd": cost, "duration_ms": 1000 * seconds, "tokens": tokens}


BASELINE = [trial("passed", 0.01, 60, 50_000), trial("failed", 0.01, 60, 50_000)]


def task(
    config: list[dict[str, Any]],
    *groups: dict[str, str],
    baseline: list[dict[str, Any]] = BASELINE,
    main: bool = True,
) -> dict[str, Any]:
    return {
        "main": main,
        "groups": groups,
        "baseline": baseline,
        "configs": [{"config": "config-1", "trials": config}],
    }


def compare(*tasks: dict[str, Any], **settings: object) -> dict[str, Any]:
    request: dict[str, Any] = {
        "baseline": "baseline",
        "comparisons": [{"config": "config-1", "planned_groups": []}],
        "tasks": [{"task": f"task-{number}", **each} for number, each in enumerate(tasks)],
        "level": 0.95,
        "minimum_difference": None,
        "maximum_unscored": 0.05,
        "exploratory": False,
        "awaiting_diagnosis": "count_as_failures",
        "cancelled": False,
        "seed": 2208,
        **settings,
    }
    response = TestClient(app).post("/compare", json=request)
    assert response.status_code == 200, response.text
    return response.json()


def of_config(*tasks: dict[str, Any], **settings: object) -> dict[str, Any]:
    """The figures of the config compared with the baseline, over all the tasks."""
    [_, config] = compare(*tasks, **settings)["configs"]
    assert config["config"] == "config-1"
    return config["figures"]


FIGURES = (
    "cost_per_trial_usd",
    "cost_per_passed_task_usd",
    "median_duration_ms",
    "tokens_per_trial",
)


def values(figures: dict[str, Any]) -> list[Any]:
    """The number of trials, then each figure, or why there is none."""
    given = [figures[name] for name in FIGURES]
    return [
        figures["trials"],
        *(each["value"] if each["state"] == "known" else each["reason"] for each in given),
    ]


# Four trials on two tasks, three of them passed.
WORKED = [
    task([trial("passed", 0.01, 60, 50_000), trial("failed", 0.02, 80, 70_000)]),
    task([trial("passed", 0.03, 70, 60_000), trial("passed", 0.04, 100, 80_000)], main=False),
]


def test_cost_time_and_tokens_are_over_the_trials_of_the_config() -> None:
    # Cost 0.01 + 0.02 + 0.03 + 0.04 = 0.10: over 4 trials 0.025, for each of 3 passed 0.0333.
    # The middle two of 60, 70, 80 and 100 seconds are 70 and 80: 75 seconds.
    # Tokens 50 + 70 + 60 + 80 = 260 thousand over 4 trials: 65 thousand.
    assert values(of_config(*WORKED)) == [
        4,
        pytest.approx(0.025),
        pytest.approx(0.1 / 3),
        75_000,
        65_000,
    ]


def test_a_config_with_no_passed_trial_has_no_cost_per_passed_task() -> None:
    figures = of_config(
        task([trial("failed", 0.01, 60, 50_000), trial("failed", 0.03, 80, 70_000)])
    )

    assert figures["cost_per_passed_task_usd"] == {"state": "missing", "reason": "no_passed_trial"}
    assert values(figures) == [2, pytest.approx(0.02), "no_passed_trial", 70_000, 60_000]


def limits(figure: dict[str, Any]) -> tuple[float, float | None]:
    return figure["interval"]["low"], figure["interval"]["high"]


# In both examples below a resample draws 10 times between two values with even chances. As worked
# out in test_compare.py, the 95% limits are 2 and 8 of the higher value and the 99% limits 1 and 9.
# For the mean of 1 cent and 2 cents that is 1.2 to 1.8 cents, and 1.1 to 1.9. The median is the
# lower value up to 4 of the higher, with a chance of 386 / 1,024, and the higher value from 6.
LOWER, HIGHER = trial("passed", 0.01, 60, 50_000), trial("passed", 0.02, 80, 60_000)
RESAMPLED = [
    pytest.param([task([LOWER] * 2)] * 5 + [task([HIGHER] * 2)] * 5, id="of tasks"),
    pytest.param([task([LOWER] * 5 + [HIGHER] * 5)], id="of the trials within a task"),
]


@pytest.mark.parametrize("tasks", RESAMPLED)
def test_the_intervals_come_from_resamples(tasks: list[dict[str, Any]]) -> None:
    figures = of_config(*tasks)

    assert values(figures)[1:] == pytest.approx([0.015, 0.015, 70_000, 55_000])
    assert limits(figures["cost_per_trial_usd"]) == pytest.approx((0.012, 0.018))
    assert limits(figures["cost_per_passed_task_usd"]) == pytest.approx((0.012, 0.018))
    assert limits(figures["median_duration_ms"]) == (60_000, 80_000)
    assert limits(figures["tokens_per_trial"]) == pytest.approx((52_000, 58_000))
    assert {figures[name]["interval"]["level"] for name in FIGURES} == {0.95}

    surer = of_config(*tasks, level=0.99)
    assert limits(surer["cost_per_trial_usd"]) == pytest.approx((0.011, 0.019))
    assert surer["cost_per_trial_usd"]["interval"]["level"] == 0.99


def test_a_task_brings_as_many_trials_to_a_resample_as_it_had() -> None:
    # Drawing two of the two tasks gives the dear one twice, both, or the cheap one twice, with
    # chances of 1/4, 1/2 and 1/4. Both are 4 trials that cost 4 cents: 1 cent each. An interval at
    # 40% leaves out 0.3 on each side, so only that one is left. The median of 4 is a cheap one's.
    dear, cheap = trial("passed", 0.04, 100, 80_000), trial("passed", 0, 60, 40_000)
    figures = of_config(task([dear]), task([cheap] * 3), level=0.4)

    assert limits(figures["cost_per_trial_usd"]) == pytest.approx((0.01, 0.01))
    assert limits(figures["median_duration_ms"]) == (60_000, 60_000)
    assert limits(figures["tokens_per_trial"]) == pytest.approx((50_000, 50_000))


@pytest.mark.parametrize("cost", [0.01, 0], ids=["paid", "free"])
def test_the_cost_per_passed_task_can_have_no_upper_limit(cost: float) -> None:
    # One of four resamples draws the failed trial twice, and then no cost is enough for a pass.
    # Another draws the passed one twice, which is the lower limit: the cost of one trial.
    figures = of_config(
        task([trial("passed", cost, 60, 50_000), trial("failed", cost, 60, 50_000)])
    )

    assert figures["cost_per_passed_task_usd"]["value"] == 2 * cost
    assert limits(figures["cost_per_passed_task_usd"]) == (cost, None)
    assert limits(figures["cost_per_trial_usd"]) == (cost, cost)


def uneven() -> list[dict[str, Any]]:
    """Tasks with one to four trials, no two alike in time and tokens."""
    return [
        task(
            [
                trial("failed" if n % 2 else "passed", 0.1, 60 + 7 * n + k, 50_000 + 900 * n * k)
                for k in range(1 + n % 4)
            ]
        )
        for n in range(12)
    ]


@pytest.mark.parametrize("level", [0.01, 0.95])
def test_every_interval_holds_its_figure(level: float) -> None:
    # At 1% an interval is narrower than what separates a figure from the middle resample. With
    # one cost for all, the sums of 0.1 differ in their last digits.
    figures = of_config(*uneven(), level=level)

    for name in FIGURES:
        low, high = limits(figures[name])
        assert low <= figures[name]["value"]
        assert high is None or figures[name]["value"] <= high


def test_the_same_seed_gives_the_same_figures() -> None:
    assert of_config(*uneven(), seed=7) == of_config(*uneven(), seed=7)
    assert of_config(*uneven(), seed=7) != of_config(*uneven(), seed=8)


def test_one_trial_with_unknown_cost_makes_the_cost_figures_unknown() -> None:
    figures = of_config(*WORKED, task([trial("failed", None, 90, 40_000)]))

    # The other figures know this trial: the middle of five is 80 seconds, and 300 / 5 = 60.
    assert values(figures) == [5, "unknown", "unknown", 80_000, 60_000]
    assert figures["cost_per_trial_usd"] == {"state": "missing", "reason": "unknown"}


def test_one_trial_with_unknown_tokens_makes_the_tokens_unknown() -> None:
    figures = of_config(*WORKED, task([trial("passed", 0.05, 90, None)]))

    # 0.15 over 5 trials, and over 4 that passed.
    assert values(figures) == [5, pytest.approx(0.03), pytest.approx(0.0375), 80_000, "unknown"]


def test_no_passed_trial_is_the_reason_whatever_is_known_of_the_cost() -> None:
    figures = of_config(task([trial("failed", None, 60, 50_000)]))

    assert values(figures) == [1, "unknown", "no_passed_trial", 60_000, 50_000]


def test_a_trial_that_was_not_scored_is_in_no_figure() -> None:
    # A platform fault says nothing about the config: not its cost, not that it is unknown.
    fault = [trial("not_scored", None, 0, None)]
    figures = of_config(*WORKED, task(fault))

    assert figures == of_config(*WORKED)
    assert values(of_config(task(fault))) == [0, *["no_scored_trial"] * 4]


def test_trials_awaiting_diagnosis_are_in_the_figures_unless_they_are_left_out() -> None:
    tasks = [*WORKED, task([trial("awaiting_diagnosis", 0.05, 90, 40_000)])]

    # 0.15 over 5 trials, and over the same 3 that passed.
    counted = values(of_config(*tasks))
    assert counted == [5, pytest.approx(0.03), pytest.approx(0.05), 80_000, 60_000]
    assert of_config(*tasks, awaiting_diagnosis="leave_out") == of_config(*WORKED)


def test_each_config_has_its_own_figures_for_each_agent() -> None:
    # The baseline  on the shop's task: 0.01 and 0.03, 50 and 70 seconds, 40 and 60 thousand.
    #               on the code helper's: 0.06 and one unknown, 90 and 110 seconds, 80 and 100.
    # config-1      on the shop's tasks: 0.02, 0.02 and 0.05, 40, 60 and 80 seconds, 30, 30 and 60.
    #               on the code helper's: 0.03, 100 seconds, 80.
    result = compare(
        task(
            [trial("passed", 0.02, 40, 30_000), trial("failed", 0.02, 60, 30_000)],
            SHOP,
            baseline=[trial("passed", 0.01, 50, 40_000), trial("failed", 0.03, 70, 60_000)],
        ),
        task(
            [trial("passed", 0.05, 80, 60_000)],
            SHOP,
            baseline=[trial("not_scored", 0, 0, 0)],
            main=False,
        ),
        task(
            [trial("failed", 0.03, 100, 80_000)],
            CODE,
            baseline=[trial("passed", 0.06, 90, 80_000), trial("passed", None, 110, 100_000)],
        ),
    )

    assert [
        (config["config"], [(each["grouping"], each["group"]) for each in config["groups"]])
        for config in result["configs"]
    ] == [
        ("baseline", [("agent", "shop-assistant"), ("agent", "code-helper")]),
        ("config-1", [("agent", "shop-assistant"), ("agent", "code-helper")]),
    ]
    baseline, config = result["configs"]
    shop, code = [values(group["figures"]) for group in baseline["groups"]]
    # 0.04 over 2 trials and over 1 passed.
    assert shop == [2, pytest.approx(0.02), pytest.approx(0.04), 60_000, 50_000]
    assert code == [2, "unknown", "unknown", 100_000, 90_000]
    # 50, 70, 90 and 110 seconds, and 280 thousand tokens over 4.
    assert values(baseline["figures"]) == [4, "unknown", "unknown", 80_000, 70_000]

    shop, code = [values(group["figures"]) for group in config["groups"]]
    # 0.09 over 3 trials and over 2 passed.
    assert shop == [3, pytest.approx(0.03), pytest.approx(0.045), 60_000, 40_000]
    assert code == [1, pytest.approx(0.03), "no_passed_trial", 100_000, 80_000]
    # 0.12 over 4 and over 2, the middle of 40, 60, 80 and 100 seconds, and 200 thousand over 4.
    assert values(config["figures"]) == [
        4,
        pytest.approx(0.03),
        pytest.approx(0.06),
        70_000,
        50_000,
    ]


def test_cost_time_and_tokens_change_nothing_else_in_the_answer() -> None:
    def answer(cost: float | None, seconds: int, tokens: int | None) -> dict[str, Any]:
        """24 tasks, enough for the test to draw at random."""
        passed, failed = (trial(each, cost, seconds, tokens) for each in ("passed", "failed"))
        tasks = [
            task([passed, passed] if n < 12 else [failed, passed if n > 14 else failed], SHOP)
            for n in range(24)
        ]
        return compare(*tasks)

    usual, dear, unknown = (
        answer(0.01, 60, 50_000),
        answer(9, 1_700, 400_000),
        answer(None, 0, None),
    )

    assert usual["comparisons"][0]["verdict"] == "better"
    assert usual["configs"] != dear["configs"]
    del usual["configs"], dear["configs"], unknown["configs"]
    assert usual == dear == unknown
