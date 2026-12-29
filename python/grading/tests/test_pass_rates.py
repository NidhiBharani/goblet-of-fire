"""Each config's own pass rate over all its tasks, which the answer to a comparison carries beside
what its trials cost and took."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from grading.app import app

RESULTS = {"p": "passed", "f": "failed", "a": "awaiting_diagnosis", "n": "not_scored"}


def trials(letters: str) -> list[dict[str, Any]]:
    used = {"cost_usd": 0.01, "duration_ms": 60_000, "tokens": 50_000}
    return [{"result": RESULTS[letter], **used} for letter in letters]


def task(baseline: str, config: str, *groups: dict[str, str], main: bool = True) -> dict[str, Any]:
    """A task and its trials, one letter each: p passed, f failed, a awaiting diagnosis, n not
    scored."""
    return {
        "main": main,
        "groups": groups,
        "baseline": trials(baseline),
        "configs": [{"config": "config-1", "trials": trials(config)}],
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


def pass_rates(*tasks: dict[str, Any], **settings: object) -> list[dict[str, Any]]:
    """Over all the tasks: the baseline's, then the config's."""
    configs = compare(*tasks, **settings)["configs"]
    assert [config["config"] for config in configs] == ["baseline", "config-1"]
    return [config["pass_rate"] for config in configs]


def test_the_pass_rate_over_all_tasks_is_the_mean_of_the_tasks_pass_rates() -> None:
    baseline, config = pass_rates(
        task("pf", "pppp"),
        task("ppf", "pf"),
        task("ffffp", "pfff", main=False),
    )

    # Baseline 1/2, 2/3 and 1/5: 41/30 over three tasks. Its trials alone would give 4 of 10.
    assert (baseline["state"], baseline["value"]) == ("known", pytest.approx(41 / 90))
    # The config 1, 1/2 and 1/4: 7/4 over three tasks. Its trials alone would give 6 of 10.
    assert (config["state"], config["value"]) == ("known", pytest.approx(7 / 12))


# In both examples below a resample draws 10 times between passing and failing with even chances. As
# worked out in test_compare.py, the 95% limits are 2 and 8 of the 10, and the 99% limits 1 and 9.
@pytest.mark.parametrize(
    "tasks",
    [
        pytest.param([task("p", "pp")] * 5 + [task("p", "ff")] * 5, id="of tasks"),
        pytest.param([task("p", "pf" * 5)], id="of the trials within a task"),
        pytest.param([task("p", "pf" * 5 + "n" * 5)], id="of the trials that were scored"),
    ],
)
@pytest.mark.parametrize(("level", "low", "high"), [(0.95, 0.2, 0.8), (0.99, 0.1, 0.9)])
def test_the_interval_comes_from_resamples(
    tasks: list[dict[str, Any]], level: float, low: float, high: float
) -> None:
    [_, config] = pass_rates(*tasks, level=level)

    assert config == {
        "state": "known",
        "value": 0.5,
        "interval": {"level": level, "low": pytest.approx(low), "high": pytest.approx(high)},
    }


def uneven() -> list[dict[str, Any]]:
    """Tasks with one to seven trials and many pass rates."""
    return [
        task("pfpff"[n % 5 :] + "p" * (n % 3), "ppfpp"[n % 4 :] + "f" * (n % 4)) for n in range(12)
    ]


@pytest.mark.parametrize("level", [0.01, 0.95, 0.999])
def test_the_interval_holds_the_pass_rate_and_stays_within_0_and_1(level: float) -> None:
    # At 1% an interval is narrower than what separates a pass rate from the middle resample.
    for rate in [
        *pass_rates(*uneven(), level=level),
        *pass_rates(task("pppf", "pfff"), task("p", "f"), level=level),
    ]:
        assert 0 <= rate["interval"]["low"] <= rate["value"] <= rate["interval"]["high"] <= 1


def test_the_same_seed_gives_the_same_interval() -> None:
    assert pass_rates(*uneven(), seed=7) == pass_rates(*uneven(), seed=7)
    assert pass_rates(*uneven(), seed=7) != pass_rates(*uneven(), seed=8)


def test_when_every_trial_ended_alike_the_other_limit_is_3_divided_by_the_number_of_tasks() -> None:
    # No resample of trials that all passed holds a failure, which is not proof that none can fail.
    none, every = pass_rates(*[task("ff", "pp")] * 12)

    assert (none["value"], none["interval"]) == (0, {"level": 0.95, "low": 0, "high": 0.25})
    assert (every["value"], every["interval"]) == (1, {"level": 0.95, "low": 0.75, "high": 1})
    # Two tasks could be anything.
    [none, _] = pass_rates(*[task("ff", "pp")] * 2)
    assert none["interval"] == {"level": 0.95, "low": 0, "high": 1}


def test_a_config_with_no_task_mostly_scored_has_no_pass_rate() -> None:
    # Half of the trials is not more than half.
    baseline, config = pass_rates(task("pf", "pn"), task("pf", "pnn"))

    assert baseline["value"] == 0.5
    assert config == {"state": "missing", "reason": "no_task_mostly_scored"}
    [_, never_started] = pass_rates(task("pf", ""), cancelled=True)
    assert never_started == config


def change_of(figures: dict[str, Any], figure: str = "pass_rate") -> float | None:
    """Its change from the baseline, or None for the baseline itself, which has none."""
    return figures["changes"] and figures["changes"][figure]


SHOP = {"grouping": "agent", "group": "shop-assistant"}
CODE = {"grouping": "agent", "group": "code-helper"}


def test_each_config_has_its_own_pass_rate_on_each_agent_and_its_change_from_the_baseline() -> None:
    baseline, config = compare(
        task("pf", "pppf", SHOP),
        task("pppp", "p", SHOP, main=False),
        task("ppf", "f", CODE),
        task("p", "pf", CODE, main=False),
        # The baseline has too few scored trials here, so only the config's own rate has the task.
        task("pn", "ppff", CODE),
    )["configs"]

    # Baseline: (1/2 + 1) / 2 = 3/4 on the shop's tasks, (2/3 + 1) / 2 = 5/6 on the code helper's.
    # Config: (3/4 + 1) / 2 = 7/8, up 1/8, and (0 + 1/2 + 1/2) / 3 = 1/3, down 1/2.
    for figures, on_shop, on_code in [
        (baseline, (3 / 4, None), (5 / 6, None)),
        (config, (7 / 8, 1 / 8), (1 / 3, -1 / 2)),
    ]:
        shop, code = figures["groups"]
        assert (shop["group"], code["group"]) == ("shop-assistant", "code-helper")
        assert (shop["pass_rate"]["value"], change_of(shop)) == pytest.approx(on_shop)
        assert (code["pass_rate"]["value"], change_of(code)) == pytest.approx(on_code)
        for rate in (shop["pass_rate"], code["pass_rate"]):
            assert 0 <= rate["interval"]["low"] < rate["value"] < rate["interval"]["high"] <= 1
            assert rate["interval"]["level"] == 0.95


def test_the_config_that_varies_most_is_named_with_the_pass_rates_given_for_it() -> None:
    result = compare(
        task("ppf", "pppf", SHOP),
        task("p", "pf", SHOP, main=False),
        task("pf", "pfffff", CODE),
        # Only one side has enough scored trials: the rate of each is over its own tasks.
        task("pn", "ppf", CODE),
    )
    [variation] = result["variations"]
    [named] = [each for each in result["configs"] if each["config"] == variation["config"]]
    given = {group["group"]: group["pass_rate"]["value"] for group in named["groups"]}

    # The config has (3/4 + 1/2) / 2 = 5/8 and (1/6 + 2/3) / 2 = 5/12, and the baseline 5/6 and 1/2.
    assert variation["config"] == "baseline"
    assert given == pytest.approx({"shop-assistant": 5 / 6, "code-helper": 1 / 2})
    assert {
        rate["group"]: rate["pass_rate"] for rate in (variation["highest"], variation["lowest"])
    } == given


def test_a_group_with_no_task_mostly_scored_has_no_pass_rate_and_no_change() -> None:
    tasks = [task("pf", "pp", SHOP), task("n", "pf", CODE)]
    missing = {"state": "missing", "reason": "no_task_mostly_scored"}

    baseline, config = compare(*tasks)["configs"]
    assert baseline["groups"][1]["pass_rate"] == missing
    assert config["groups"][1]["pass_rate"]["value"] == 0.5
    assert [change_of(group) for group in config["groups"]] == [0.5, None]

    [_, config] = compare(task("pf", "pp", SHOP), task("pf", "n", CODE))["configs"]
    assert config["groups"][1]["pass_rate"] == missing
    assert change_of(config["groups"][1]) is None


def test_trials_awaiting_diagnosis_are_in_the_pass_rate_unless_they_are_left_out() -> None:
    tasks = [task("pf", "pppfa", SHOP), task("pf", "pa", SHOP)]

    def of_config(**settings: object) -> tuple[Any, Any]:
        [_, config] = compare(*tasks, **settings)["configs"]
        [shop] = config["groups"]
        assert shop["pass_rate"] == config["pass_rate"]
        return config["pass_rate"], change_of(shop)

    # As failures: (3/5 + 1/2) / 2. Left out: 3/4 on the first task, and too few on the second.
    counted, change = of_config()
    assert (counted["value"], change) == pytest.approx((0.55, 0.05))
    left_out, change = of_config(awaiting_diagnosis="leave_out")
    assert (left_out["value"], change) == (0.75, 0.25)
    [_, without] = pass_rates(task("pf", "pppf"))
    assert left_out == without


def test_a_config_has_its_own_pass_rate_on_the_main_tasks_and_on_the_others() -> None:
    [baseline, config] = compare(
        task("pf", "pppf", SHOP),
        task("p", "f", SHOP),
        task("ppf", "p", SHOP, main=False),
        task("p", "pf", CODE),
    )["configs"]
    [shop, code] = config["groups"]

    # Baseline (1/2 + 1 + 1) / 3 on the main tasks and 2/3 on the other one.
    assert baseline["main_pass_rate"]["value"] == pytest.approx(5 / 6)
    assert baseline["other_pass_rate"]["value"] == pytest.approx(2 / 3)
    assert baseline["changes"] is None
    # Config (3/4 + 0 + 1/2) / 3 = 5/12 and 1.
    assert config["main_pass_rate"]["value"] == pytest.approx(5 / 12)
    assert config["other_pass_rate"]["value"] == 1
    assert change_of(config, "main_pass_rate") == pytest.approx(-5 / 12)
    assert change_of(config, "other_pass_rate") == pytest.approx(1 / 3)
    # On the shop's main tasks 3/8 against 3/4.
    assert shop["main_pass_rate"]["value"] == pytest.approx(3 / 8)
    assert change_of(shop, "main_pass_rate") == pytest.approx(-3 / 8)
    # The code helper has no other task, which is no pass rate of zero.
    assert code["other_pass_rate"] == {"state": "missing", "reason": "no_task_mostly_scored"}
    assert change_of(code, "other_pass_rate") is None


def test_cost_time_and_tokens_have_their_change_from_the_baseline_in_each_group() -> None:
    dearer = task("pf", "pf", SHOP)
    dearer["configs"][0]["trials"] = [
        {"result": "passed", "cost_usd": 0.04, "duration_ms": 90_000, "tokens": 30_000},
        {"result": "failed", "cost_usd": 0.02, "duration_ms": 70_000, "tokens": 40_000},
    ]
    unknown = task("p", "p", CODE)
    unknown["configs"][0]["trials"][0]["cost_usd"] = None
    [baseline, config] = compare(dearer, unknown)["configs"]
    [shop, code] = config["groups"]

    # The baseline's trials cost 0.01, took 60 s and used 50,000 tokens each.
    assert change_of(shop, "cost_per_trial_usd") == pytest.approx(0.02)
    assert change_of(shop, "median_duration_ms") == pytest.approx(20_000)
    assert change_of(shop, "tokens_per_trial") == pytest.approx(-15_000)
    assert change_of(code, "cost_per_trial_usd") is None
    assert change_of(code, "tokens_per_trial") == 0
    # Over both: the median of 60, 70 and 90 s is 10 s more.
    assert change_of(config, "median_duration_ms") == pytest.approx(10_000)
    assert [group["changes"] for group in baseline["groups"]] == [None, None]


def test_run_figures_over_shared_tasks() -> None:
    # One task always passes, one always fails. Drawing two gives 0, 1/2, 1
    # with probabilities 1/4, 1/2, 1/4 even with unequal trial counts.
    first = trials("ppp")
    first[0]["cost_usd"] = None
    response = TestClient(app).post(
        "/run-figures",
        json={
            "tasks": [
                {"task": "a", "agent": "shop", "trials": first},
                {"task": "b", "agent": "shop", "trials": trials("f")},
            ],
            "seed": 32,
            "level": 0.95,
            "awaiting_diagnosis": "count_as_failures",
        },
    )
    assert response.status_code == 200
    data = response.json()
    assert data["overall"]["pass_rate"] == {
        "state": "known",
        "value": 0.5,
        "interval": {"level": 0.95, "low": 0, "high": 1},
    }
    assert data["by_agent"][0]["pass_rate"] == data["overall"]["pass_rate"]
    assert [t["pass_rate"]["value"] for t in data["by_task"]] == [1, 0]
    assert data["overall"]["figures"]["cost_per_trial_usd"]["state"] == "missing"


def test_reliability_includes_tasks_without_a_shared_score() -> None:
    response = TestClient(app).post(
        "/run-figures",
        json={
            "tasks": [],
            "clean_tasks": [True, False, True, True],
            "seed": 32,
            "level": 0.95,
            "awaiting_diagnosis": "leave_out",
        },
    )
    assert response.status_code == 200
    result = response.json()
    assert result["overall"]["pass_rate"]["state"] == "missing"
    reliability = result["reliability"]
    assert reliability["clean"] == 3
    assert reliability["total"] == 4
    assert reliability["value"] == 0.75
    # Wilson score limits for three successes in four independent tasks.
    assert reliability["interval"]["low"] == pytest.approx(0.300642, abs=1e-6)
    assert reliability["interval"]["high"] == pytest.approx(0.954413, abs=1e-6)
