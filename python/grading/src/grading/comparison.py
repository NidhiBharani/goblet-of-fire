"""Compares a config with the baseline from the trial results of both.

The method is docs/prd/rules.md, Verdict method, steps 3 to 8. The task is the unit of analysis:
repeated trials say more about a task and are never further tasks (ADR-0005).
"""

from collections.abc import Sequence
from statistics import fmean
from typing import Literal

import numpy as np
from numpy.typing import NDArray

from contracts import (
    ComparedTrial,
    ComparisonMethod,
    ComparisonRequest,
    ComparisonResult,
    FailedCount,
    FailedTrials,
    Interval,
    MainTasksResult,
    OtherTasksResult,
    ScoredCount,
    TaskDifference,
    TaskLeftOut,
    TaskPassRate,
)

RESAMPLES = 10_000

# Up to this many main tasks the test tries every arrangement of signs, above it a random choice.
MOST_TASKS_FOR_EVERY_ARRANGEMENT = 20
RANDOM_ARRANGEMENTS = 10_000


def compare(request: ComparisonRequest) -> ComparisonResult:
    tasks: list[TaskDifference] = []
    left_out: list[TaskLeftOut] = []
    for task in request.tasks:
        counts = _scored(task.baseline), _scored(task.config)
        if any(2 * count.scored <= count.trials for count in counts):
            left_out.append(
                TaskLeftOut(task=task.task, main=task.main, baseline=counts[0], config=counts[1])
            )
            continue
        baseline, config = _pass_rate(task.baseline), _pass_rate(task.config)
        tasks.append(
            TaskDifference(
                task=task.task,
                main=task.main,
                baseline=baseline,
                config=config,
                difference=config.pass_rate - baseline.pass_rate,
            )
        )
    main = [task for task in tasks if task.main]
    others = [task for task in tasks if not task.main]
    every_arrangement = len(main) <= MOST_TASKS_FOR_EVERY_ARRANGEMENT
    arrangements = 2 ** len(main) if every_arrangement else RANDOM_ARRANGEMENTS
    return ComparisonResult(
        main_tasks=_main_tasks(main, request.level, request.seed) if main else None,
        other_tasks=_other_tasks(others) if others else None,
        tasks=tasks,
        left_out=left_out,
        method=ComparisonMethod(
            test="paired_permutation",
            arrangements=arrangements if main else 0,
            every_arrangement=every_arrangement,
            resamples=RESAMPLES,
            seed=request.seed,
        ),
    )


def _scored(trials: Sequence[ComparedTrial]) -> ScoredCount:
    scored = sum(trial.result != "not_scored" for trial in trials)
    return ScoredCount(scored=scored, trials=len(trials))


def _pass_rate(trials: Sequence[ComparedTrial]) -> TaskPassRate:
    passed = sum(trial.result == "passed" for trial in trials)
    scored = _scored(trials).scored
    return TaskPassRate(passed=passed, scored=scored, pass_rate=passed / scored)


def _main_tasks(tasks: Sequence[TaskDifference], level: float, seed: int) -> MainTasksResult:
    difference = fmean(task.difference for task in tasks)
    # Each has its own random numbers, so that neither depends on how many the other takes.
    for_interval, for_test = np.random.default_rng(seed).spawn(2)
    interval = _interval(tasks, level, for_interval)
    p_value = _p_value([task.difference for task in tasks], for_test)
    verdict: Literal["better", "worse", "inconclusive"] = "inconclusive"
    if p_value < 1 - level:
        verdict = "better" if difference > 0 else "worse"
    hidden_gap = max(abs(interval.low), abs(interval.high)) if verdict == "inconclusive" else None
    return MainTasksResult(
        verdict=verdict,
        tasks=len(tasks),
        baseline_pass_rate=fmean(task.baseline.pass_rate for task in tasks),
        config_pass_rate=fmean(task.config.pass_rate for task in tasks),
        difference=difference,
        points=100 * difference,
        failed_trials=_failed_trials(tasks),
        interval=interval,
        p_value=p_value,
        largest_hidden_gap=hidden_gap,
    )


def _other_tasks(tasks: Sequence[TaskDifference]) -> OtherTasksResult:
    return OtherTasksResult(
        tasks=len(tasks),
        baseline_pass_rate=fmean(task.baseline.pass_rate for task in tasks),
        config_pass_rate=fmean(task.config.pass_rate for task in tasks),
        difference=fmean(task.difference for task in tasks),
    )


def _failed_trials(tasks: Sequence[TaskDifference]) -> FailedTrials:
    baseline = _failed([task.baseline for task in tasks])
    config = _failed([task.config for task in tasks])
    ratio = baseline.failed / config.failed if config.failed else None
    return FailedTrials(baseline=baseline, config=config, ratio=ratio)


def _failed(rates: Sequence[TaskPassRate]) -> FailedCount:
    scored = sum(rate.scored for rate in rates)
    return FailedCount(failed=scored - sum(rate.passed for rate in rates), scored=scored)


def _interval(
    tasks: Sequence[TaskDifference], level: float, random: np.random.Generator
) -> Interval:
    """A bootstrap over tasks, then over the scored trials within each task drawn."""
    if all(task.difference == 0 for task in tasks):
        # The resamples would show no doubt at all.
        limit = min(3 / len(tasks), 1)
        return Interval(level=level, low=-limit, high=limit)
    drawn = random.integers(len(tasks), size=(RESAMPLES, len(tasks)))

    def pass_rates(rates: Sequence[TaskPassRate]) -> NDArray[np.float64]:
        """Drawing trials with replacement passes as many of them as a binomial draw does."""
        scored = np.array([rate.scored for rate in rates])[drawn]
        return random.binomial(scored, np.array([rate.pass_rate for rate in rates])[drawn]) / scored

    baseline = pass_rates([task.baseline for task in tasks])
    config = pass_rates([task.config for task in tasks])
    outside = (1 - level) / 2
    low, high = np.quantile((config - baseline).mean(axis=1), (outside, 1 - outside))
    return Interval(level=level, low=float(low), high=float(high))


def _p_value(differences: Sequence[float], random: np.random.Generator) -> float:
    """The paired permutation test: two-sided, flipping the sign of each task's difference."""
    # Sums that are equal on paper can differ in their last digits.
    observed = abs(sum(differences)) - 1e-9
    if len(differences) <= MOST_TASKS_FOR_EVERY_ARRANGEMENT:
        sums = np.zeros(1)
        for difference in differences:
            sums = np.concatenate((sums + difference, sums - difference))
        return float(np.mean(np.abs(sums) >= observed))
    signs = random.choice((-1.0, 1.0), size=(RANDOM_ARRANGEMENTS, len(differences)))
    as_far = np.count_nonzero(np.abs(signs @ np.array(differences)) >= observed)
    # A random choice may miss the observed arrangement, so it is counted beside them.
    return (int(as_far) + 1) / (RANDOM_ARRANGEMENTS + 1)
