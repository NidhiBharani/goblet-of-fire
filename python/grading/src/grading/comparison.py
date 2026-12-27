"""Compares the configs of an experiment with its baseline, from the trial results.

The method is docs/prd/rules.md, Verdict method, steps 3 to 10. The task is the unit of analysis:
repeated trials say more about a task and are never further tasks (ADR-0005).
"""

from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, replace
from statistics import fmean
from typing import Literal

import numpy as np
from numpy.typing import NDArray

from contracts import (
    ComparedTask,
    ComparedTrial,
    ComparisonMethod,
    ComparisonOutcome,
    ComparisonRequest,
    ComparisonResult,
    ConfigFigures,
    ExperimentCancelled,
    FailedCount,
    FailedTrials,
    FlipsIfMissingFailed,
    GroupFigures,
    GroupNotPlanned,
    GroupOutcome,
    GroupPassRate,
    GroupVariation,
    Interval,
    MainTasksResult,
    OtherTasksResult,
    PlannedComparison,
    ScoredCount,
    SecondaryFigures,
    TaskDifference,
    TaskGroup,
    TaskLeftOut,
    TaskPassRate,
    TooFewMainTasks,
    TooManyUnscored,
)
from grading import permutation, secondary_figures
from grading.permutation import MOST_TASKS_FOR_EVERY_ARRANGEMENT, RANDOM_ARRANGEMENTS

RESAMPLES = 10_000

FEWEST_MAIN_TASKS = 10

type Verdict = Literal["better", "worse", "inconclusive", "same"]
type StoppingRule = (
    TooFewMainTasks | TooManyUnscored | FlipsIfMissingFailed | ExperimentCancelled | GroupNotPlanned
)


@dataclass(frozen=True)
class _Count:
    """One config's trials on one task."""

    passed: int
    failed: int
    not_scored: int
    awaiting_diagnosis: int
    """Those left out. Counted as failures, they are failed trials like any other."""

    @property
    def scored(self) -> int:
        return self.passed + self.failed

    @property
    def missing(self) -> int:
        return self.not_scored + self.awaiting_diagnosis

    @property
    def trials(self) -> int:
        return self.scored + self.missing

    @property
    def mostly_scored(self) -> bool:
        return 2 * self.scored > self.trials

    def with_missing_failed(self) -> _Count:
        return _Count(self.passed, self.failed + self.missing, 0, 0)


@dataclass(frozen=True)
class _Task:
    """One task with the trials of the baseline and of the config compared with it."""

    task: str
    main: bool
    baseline: _Count
    config: _Count

    @property
    def is_compared(self) -> bool:
        return self.baseline.mostly_scored and self.config.mostly_scored


@dataclass(frozen=True)
class _Comparison:
    """One config on the tasks that one set of figures is about: all of them, or one group."""

    config: str
    group: TaskGroup | None
    planned: bool
    tasks: list[_Task]

    @property
    def counts(self) -> list[_Count]:
        return [count for task in self.tasks for count in (task.baseline, task.config)]

    def with_missing_failed(self) -> _Comparison:
        return replace(
            self,
            tasks=[
                replace(
                    task,
                    baseline=task.baseline.with_missing_failed(),
                    config=task.config.with_missing_failed(),
                )
                for task in self.tasks
            ],
        )


@dataclass(frozen=True)
class _Step:
    """Where a comparison stands in the Holm correction."""

    corrected_p_value: float
    level: float


@dataclass(frozen=True)
class _Reading:
    """What a comparison shows, before any rule can stop its verdict."""

    differences: list[TaskDifference]
    verdict: Verdict | None
    main_tasks: MainTasksResult | None


def compare(request: ComparisonRequest) -> ComparisonResult:
    return ComparisonResult(
        comparisons=comparison_outcomes(request),
        configs=_configs(request),
        variations=_variations(request),
        method=ComparisonMethod(
            test="paired_permutation",
            correction="holm",
            comparisons=sum(comparison.planned for comparison in _all_comparisons(request)),
            resamples=RESAMPLES,
            seed=request.seed,
        ),
    )


def comparison_outcomes(request: ComparisonRequest) -> list[ComparisonOutcome]:
    """The verdicts and what they rest on, without the figures beside them, which take far longer
    to work out and never change a verdict."""
    comparisons = _all_comparisons(request)
    as_scored = _read(comparisons, request)
    missing = [count for comparison in comparisons for count in comparison.counts if count.missing]
    # One config's missing trials can move the correction of every comparison.
    if_missing_failed = (
        _read([each.with_missing_failed() for each in comparisons], request)
        if missing
        else as_scored
    )
    outcomes: list[ComparisonOutcome] = []
    for comparison, reading, if_failed in zip(
        comparisons, as_scored, if_missing_failed, strict=True
    ):
        stopped_by = _stopping_rules(request, comparison)
        # Only a verdict that would otherwise be given can flip.
        if not stopped_by and if_failed.verdict != reading.verdict:
            stopped_by = _flip(reading.verdict, if_failed.verdict, _score_missing(missing))
        verdict = "no_verdict" if stopped_by or reading.verdict is None else reading.verdict
        others = [task for task in reading.differences if not task.main]
        other_tasks = _other_tasks(others) if others else None
        if comparison.group:
            # A comparison comes before its groups.
            outcomes[-1].groups.append(
                GroupOutcome(
                    grouping=comparison.group.grouping,
                    group=comparison.group.group,
                    verdict=verdict,
                    stopped_by=stopped_by,
                    main_tasks=reading.main_tasks,
                    other_tasks=other_tasks,
                )
            )
        else:
            outcomes.append(
                ComparisonOutcome(
                    config=comparison.config,
                    verdict=verdict,
                    stopped_by=stopped_by,
                    main_tasks=reading.main_tasks,
                    other_tasks=other_tasks,
                    tasks=reading.differences,
                    left_out=[
                        TaskLeftOut(
                            task=task.task,
                            main=task.main,
                            baseline=_scored(task.baseline),
                            config=_scored(task.config),
                        )
                        for task in comparison.tasks
                        if not task.is_compared
                    ],
                    groups=[],
                )
            )
    return outcomes


def _groups(request: ComparisonRequest) -> list[TaskGroup]:
    """Every group of the request once, in the order it first names them."""
    groups: list[TaskGroup] = []
    for task in request.tasks:
        groups.extend(group for group in task.groups if group not in groups)
    return groups


def _all_comparisons(request: ComparisonRequest) -> list[_Comparison]:
    return [
        comparison
        for planned in request.comparisons
        for comparison in _comparisons(request, planned)
    ]


def _comparisons(request: ComparisonRequest, planned: PlannedComparison) -> list[_Comparison]:
    """The config on all the tasks, then on each group of them."""
    tasks = [
        _Task(task.task, task.main, _count(task.baseline, request), _count(trials, request))
        for task in request.tasks
        for trials in [_trials(task, planned.config)]
    ]
    return [
        _Comparison(planned.config, None, planned=True, tasks=tasks),
        *(
            _Comparison(
                planned.config,
                group,
                planned=group in planned.planned_groups,
                tasks=[
                    counted
                    for counted, task in zip(tasks, request.tasks, strict=True)
                    if group in task.groups
                ],
            )
            for group in _groups(request)
        ),
    ]


def _trials(task: ComparedTask, config: str) -> list[ComparedTrial]:
    [trials] = [side.trials for side in task.configs if side.config == config]
    return trials


def _sides(request: ComparisonRequest) -> dict[str, list[Sequence[ComparedTrial]]]:
    """Each config's trials on every task, the baseline before the others."""
    sides: dict[str, list[Sequence[ComparedTrial]]] = {
        request.baseline: [task.baseline for task in request.tasks]
    }
    for planned in request.comparisons:
        sides[planned.config] = [_trials(task, planned.config) for task in request.tasks]
    return sides


def _configs(request: ComparisonRequest) -> list[ConfigFigures]:
    """What the trials of each config cost and took, on all the tasks and on each group of them."""
    missing = {"not_scored"}
    if request.awaiting_diagnosis == "leave_out":
        missing.add("awaiting_diagnosis")

    def figures(tasks: Sequence[Sequence[ComparedTrial]]) -> SecondaryFigures:
        scored = [[trial for trial in trials if trial.result not in missing] for trials in tasks]
        _, _, random = _random(request.seed)
        return secondary_figures.work_out(scored, request.level, RESAMPLES, random)

    return [
        ConfigFigures(
            config=config,
            figures=figures(sides),
            groups=[
                GroupFigures(
                    grouping=group.grouping,
                    group=group.group,
                    figures=figures(
                        [
                            trials
                            for trials, task in zip(sides, request.tasks, strict=True)
                            if group in task.groups
                        ]
                    ),
                )
                for group in _groups(request)
            ],
        )
        for config, sides in _sides(request).items()
    ]


def _variations(request: ComparisonRequest) -> list[GroupVariation]:
    """For each grouping, the config whose pass rate has the widest range. Of two that are equal it
    is the first, the baseline before the others."""
    widest: dict[str, GroupVariation] = {}
    for config, sides in _sides(request).items():
        counts = [_count(trials, request) for trials in sides]
        rates: dict[str, list[GroupPassRate]] = {}
        for group in _groups(request):
            passed = [
                count.passed / count.scored
                for count, task in zip(counts, request.tasks, strict=True)
                if group in task.groups and count.mostly_scored
            ]
            if passed:
                rate = GroupPassRate(group=group.group, pass_rate=fmean(passed))
                rates.setdefault(group.grouping, []).append(rate)
        for grouping, of_groups in rates.items():
            highest = max(of_groups, key=lambda rate: rate.pass_rate)
            lowest = min(of_groups, key=lambda rate: rate.pass_rate)
            difference = highest.pass_rate - lowest.pass_rate
            # Rates that are equal on paper can differ in their last digits.
            if difference > (widest[grouping].difference if grouping in widest else 0) + 1e-9:
                widest[grouping] = GroupVariation(
                    grouping=grouping,
                    config=config,
                    highest=highest,
                    lowest=lowest,
                    difference=difference,
                )
    return list(widest.values())


def _count(trials: Sequence[ComparedTrial], request: ComparisonRequest) -> _Count:
    results = Counter(trial.result for trial in trials)
    awaiting = results["awaiting_diagnosis"]
    left_out = awaiting if request.awaiting_diagnosis == "leave_out" else 0
    return _Count(
        passed=results["passed"],
        failed=results["failed"] + awaiting - left_out,
        not_scored=results["not_scored"],
        awaiting_diagnosis=left_out,
    )


def _read(comparisons: Sequence[_Comparison], request: ComparisonRequest) -> list[_Reading]:
    differences = [
        [_difference(task) for task in comparison.tasks if task.is_compared]
        for comparison in comparisons
    ]
    main = [[task for task in tasks if task.main] for tasks in differences]
    p_values = [_p_value(tasks, request.seed) for tasks in main]
    planned = [index for index, comparison in enumerate(comparisons) if comparison.planned]
    corrected = _holm([p_values[index] for index in planned], request.level)
    steps = dict(zip(planned, corrected, strict=True))
    return [
        _Reading(tasks, *_main_tasks(main[index], p_values[index], steps.get(index), request))
        for index, tasks in enumerate(differences)
    ]


def _stopping_rules(
    request: ComparisonRequest,
    comparison: _Comparison,
) -> list[StoppingRule]:
    if request.cancelled:
        # The others could be put right, and this one cannot.
        fix = "Run the experiment again: a cancelled one never gets a verdict."
        return [ExperimentCancelled(rule="cancelled", fix=fix)]
    rules: list[StoppingRule] = []
    main = [task for task in comparison.tasks if task.main]
    left_out = [task for task in main if not task.is_compared]
    compared = len(main) - len(left_out)
    if compared < FEWEST_MAIN_TASKS:
        fix = f"Compare at least {FEWEST_MAIN_TASKS} main tasks."
        if left_out:
            fix += f" {len(left_out)} more had too few scored trials. "
            fix += _score_missing(
                [count for task in left_out for count in (task.baseline, task.config)]
            )
        rules.append(
            TooFewMainTasks(
                rule="too_few_main_tasks", main_tasks=compared, needed=FEWEST_MAIN_TASKS, fix=fix
            )
        )
    for config, counts in (
        (request.baseline, [task.baseline for task in comparison.tasks]),
        (comparison.config, [task.config for task in comparison.tasks]),
    ):
        missing = sum(count.missing for count in counts)
        trials = sum(count.trials for count in counts)
        if missing and missing / trials > request.maximum_unscored:
            rules.append(
                TooManyUnscored(
                    rule="too_many_unscored",
                    config=config,
                    unscored=missing,
                    trials=trials,
                    share=missing / trials,
                    maximum=request.maximum_unscored,
                    fix=f"At most {100 * request.maximum_unscored:g}% may be missing. "
                    + _score_missing(counts),
                )
            )
    if not comparison.planned:
        fix = "Plan a verdict for this group in a new experiment, before it runs."
        rules.append(GroupNotPlanned(rule="not_planned", fix=fix))
    return rules


def _flip(verdict: Verdict | None, if_failed: Verdict | None, fix: str) -> list[StoppingRule]:
    if not verdict or not if_failed:
        return []
    return [
        FlipsIfMissingFailed(
            rule="flips_if_missing_failed", verdict=verdict, verdict_if_failed=if_failed, fix=fix
        )
    ]


def _score_missing(counts: Sequence[_Count]) -> str:
    """How to get a scored result for the trials that are missing."""
    fixes: list[str] = []
    if any(count.not_scored for count in counts):
        fixes.append("Run the trials that were not scored again.")
    if any(count.awaiting_diagnosis for count in counts):
        fixes.append("Diagnose the trials that await it, or count them as failures.")
    return " ".join(fixes)


def _scored(count: _Count) -> ScoredCount:
    return ScoredCount(scored=count.scored, trials=count.trials)


def _pass_rate(count: _Count) -> TaskPassRate:
    return TaskPassRate(
        passed=count.passed, scored=count.scored, pass_rate=count.passed / count.scored
    )


def _difference(task: _Task) -> TaskDifference:
    baseline, config = _pass_rate(task.baseline), _pass_rate(task.config)
    return TaskDifference(
        task=task.task,
        main=task.main,
        baseline=baseline,
        config=config,
        difference=config.pass_rate - baseline.pass_rate,
    )


def _holm(p_values: Sequence[float], level: float) -> list[_Step]:
    """The Holm correction: the smallest p-value meets the strictest bar, the next a lower one."""
    steps: dict[int, _Step] = {}
    corrected = 0.0
    for place, index in enumerate(sorted(range(len(p_values)), key=lambda i: p_values[i])):
        left = len(p_values) - place
        # A corrected p-value is never below that of a smaller one.
        corrected = max(corrected, min(left * p_values[index], 1))
        steps[index] = _Step(corrected, 1 - (1 - level) / left)
    return [steps[index] for index in range(len(p_values))]


def _main_tasks(
    tasks: Sequence[TaskDifference], p_value: float, step: _Step | None, request: ComparisonRequest
) -> tuple[Verdict | None, MainTasksResult | None]:
    """What the main tasks show. With no step in the correction they show it without a verdict."""
    if not tasks:
        return None, None
    difference = fmean(task.difference for task in tasks)
    interval = _interval(tasks, step.level if step else request.level, request.seed)
    verdict = _verdict(difference, interval, step, request) if step else None
    hidden_gap = max(abs(interval.low), abs(interval.high)) if verdict == "inconclusive" else None
    every_arrangement = len(tasks) <= MOST_TASKS_FOR_EVERY_ARRANGEMENT
    return verdict, MainTasksResult(
        tasks=len(tasks),
        baseline_pass_rate=fmean(task.baseline.pass_rate for task in tasks),
        config_pass_rate=fmean(task.config.pass_rate for task in tasks),
        difference=difference,
        points=100 * difference,
        failed_trials=_failed_trials(tasks),
        interval=interval,
        p_value=p_value,
        corrected_p_value=step.corrected_p_value if step else None,
        arrangements=2 ** len(tasks) if every_arrangement else RANDOM_ARRANGEMENTS,
        every_arrangement=every_arrangement,
        largest_hidden_gap=hidden_gap,
    )


def _verdict(
    difference: float, interval: Interval, step: _Step, request: ComparisonRequest
) -> Verdict:
    smallest = request.minimum_difference
    # Once a minimum is set, a difference known to be smaller does not count, however sure it is.
    if smallest is not None and -smallest < interval.low and interval.high < smallest:
        return "same"
    if step.corrected_p_value < 1 - request.level:
        return "better" if difference > 0 else "worse"
    return "inconclusive"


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


def _random(
    seed: int,
) -> tuple[np.random.Generator, np.random.Generator, np.random.Generator]:
    """The random numbers of the interval, of the test and of the secondary figures: none depends on
    how many another takes. Every comparison and config starts from the same seed, so none depends
    on which others there are."""
    for_interval, for_test, for_figures = np.random.default_rng(seed).spawn(3)
    return for_interval, for_test, for_figures


def _interval(tasks: Sequence[TaskDifference], level: float, seed: int) -> Interval:
    """A bootstrap over tasks, then over the scored trials within each task drawn."""
    if all(task.difference == 0 for task in tasks):
        # The resamples would show no doubt at all.
        limit = min(3 / len(tasks), 1)
        return Interval(level=level, low=-limit, high=limit)
    random, _, _ = _random(seed)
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


def _p_value(tasks: Sequence[TaskDifference], seed: int) -> float:
    """The paired permutation test on the differences of the tasks. With no task there is one
    arrangement, the observed one, and the p-value is 1."""
    _, random, _ = _random(seed)
    differences = np.array([[task.difference for task in tasks]])
    return float(permutation.p_values(differences, random)[0])
