"""Compares each pair of configs from the same experiment's trial results.

The method is docs/prd/rules.md, Verdict method, steps 3 to 10. The task is the unit of analysis:
repeated trials say more about a task and are never further tasks (ADR-0005).
"""

from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from math import sqrt
from statistics import NormalDist, fmean
from typing import Literal, NamedTuple

import numpy as np
from numpy.typing import NDArray

from contracts import (
    ChangesFromBaseline,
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
    KnownFigure,
    KnownPassRate,
    MainTasksResult,
    MissingFigure,
    MissingPassRate,
    OtherTasksResult,
    PassRateInterval,
    PlannedComparison,
    RunFiguresRequest,
    RunFiguresResult,
    RunMeasures,
    RunReliability,
    RunTask,
    ScoredCount,
    SecondaryFigures,
    SharedMemory,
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

# With fewer main tasks there is no verdict (docs/prd/rules.md, Verdict method, step 9).
FEWEST_MAIN_TASKS = 10

type Verdict = Literal["better", "worse", "inconclusive", "same"]
type MeanPassRate = KnownPassRate | MissingPassRate
type StoppingRule = (
    TooFewMainTasks
    | TooManyUnscored
    | FlipsIfMissingFailed
    | ExperimentCancelled
    | GroupNotPlanned
    | SharedMemory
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

    reference: str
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
    configs = _configs(request)
    return ComparisonResult(
        comparisons=comparison_outcomes(request),
        configs=configs,
        variations=_variations(configs),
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
                    reference=comparison.reference,
                    config=comparison.config,
                    verdict=verdict,
                    stopped_by=stopped_by,
                    main_tasks=reading.main_tasks,
                    other_tasks=other_tasks,
                    # Changes that are equal on paper can differ in their last digits.
                    tasks=sorted(reading.differences, key=lambda task: round(task.difference, 9)),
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
    reference = planned.reference or request.baseline

    def count(task: ComparedTask, config: str) -> _Count:
        trials = task.baseline if config == request.baseline else _trials(task, config)
        return _count(trials, request)

    tasks = [
        _Task(task.task, task.main, count(task, reference), count(task, planned.config))
        for task in request.tasks
    ]
    return [
        _Comparison(reference, planned.config, None, planned=not request.exploratory, tasks=tasks),
        *(
            _Comparison(
                reference,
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
    for task in request.tasks:
        for side in task.configs:
            sides.setdefault(side.config, []).append(side.trials)
    return sides


@dataclass(frozen=True)
class _OwnFigures:
    """What one config's trials show by themselves, on all the tasks or on one group of them."""

    pass_rate: MeanPassRate
    main_pass_rate: MeanPassRate
    other_pass_rate: MeanPassRate
    figures: SecondaryFigures

    def changes_from(self, baseline: _OwnFigures) -> ChangesFromBaseline:
        def cost_or_time(
            figure: Callable[[SecondaryFigures], KnownFigure | MissingFigure],
        ) -> float | None:
            return _change(figure(baseline.figures), figure(self.figures))

        return ChangesFromBaseline(
            pass_rate=_change(baseline.pass_rate, self.pass_rate),
            main_pass_rate=_change(baseline.main_pass_rate, self.main_pass_rate),
            other_pass_rate=_change(baseline.other_pass_rate, self.other_pass_rate),
            cost_per_trial_usd=cost_or_time(lambda figures: figures.cost_per_trial_usd),
            cost_per_passed_task_usd=cost_or_time(lambda figures: figures.cost_per_passed_task_usd),
            median_duration_ms=cost_or_time(lambda figures: figures.median_duration_ms),
            tokens_per_trial=cost_or_time(lambda figures: figures.tokens_per_trial),
        )


def _configs(request: ComparisonRequest) -> list[ConfigFigures]:
    """What the trials of each config passed, cost and took, on all the tasks and on each group of
    them."""
    groups = _groups(request)
    in_groups = [[group in task.groups for task in request.tasks] for group in groups]
    configs: list[ConfigFigures] = []
    of_baseline: list[_OwnFigures] = []
    for config, sides in _sides(request).items():
        [overall, *by_group] = own = [
            _own_figures(sides, chosen, request)
            for chosen in ([True] * len(request.tasks), *in_groups)
        ]
        # The baseline comes first, and has nothing to change from.
        [change, *group_changes] = (
            [mine.changes_from(baseline) for mine, baseline in zip(own, of_baseline, strict=True)]
            if of_baseline
            else [None] * len(own)
        )
        of_baseline = of_baseline or own
        configs.append(
            ConfigFigures(
                config=config,
                pass_rate=overall.pass_rate,
                main_pass_rate=overall.main_pass_rate,
                other_pass_rate=overall.other_pass_rate,
                figures=overall.figures,
                changes=change,
                groups=[
                    GroupFigures(
                        grouping=group.grouping,
                        group=group.group,
                        pass_rate=mine.pass_rate,
                        main_pass_rate=mine.main_pass_rate,
                        other_pass_rate=mine.other_pass_rate,
                        figures=mine.figures,
                        changes=changes,
                    )
                    for group, mine, changes in zip(groups, by_group, group_changes, strict=True)
                ],
            )
        )
    return configs


def _own_figures(
    sides: Sequence[Sequence[ComparedTrial]], chosen: Sequence[bool], request: ComparisonRequest
) -> _OwnFigures:
    """One config's figures over the chosen tasks, from its trials on every task."""
    tasks = [
        (task.main, trials)
        for task, trials, is_chosen in zip(request.tasks, sides, chosen, strict=True)
        if is_chosen
    ]
    return _OwnFigures(
        pass_rate=_mean_pass_rate([trials for _, trials in tasks], request),
        main_pass_rate=_mean_pass_rate([trials for main, trials in tasks if main], request),
        other_pass_rate=_mean_pass_rate([trials for main, trials in tasks if not main], request),
        figures=_figures([trials for _, trials in tasks], request),
    )


def _figures(
    tasks: Sequence[Sequence[ComparedTrial]], request: ComparisonRequest | RunFiguresRequest
) -> SecondaryFigures:
    """What the trials that count on these tasks cost and took."""
    missing = {"not_scored"}
    if request.awaiting_diagnosis == "leave_out":
        missing.add("awaiting_diagnosis")
    scored = [[trial for trial in trials if trial.result not in missing] for trials in tasks]
    return secondary_figures.work_out(
        scored, request.level, RESAMPLES, _random(request.seed).for_figures
    )


def _change(
    baseline: MeanPassRate | KnownFigure | MissingFigure,
    config: MeanPassRate | KnownFigure | MissingFigure,
) -> float | None:
    if baseline.state == "missing" or config.state == "missing":
        return None
    return config.value - baseline.value


def _mean_pass_rate(
    tasks: Sequence[Sequence[ComparedTrial]], request: ComparisonRequest | RunFiguresRequest
) -> MeanPassRate:
    """One config's pass rate over the tasks that have enough of its trials scored."""
    counts = [_count(trials, request) for trials in tasks]
    rates = [_pass_rate(count) for count in counts if count.mostly_scored]
    if not rates:
        return MissingPassRate(state="missing", reason="no_task_mostly_scored")
    value = fmean(rate.pass_rate for rate in rates)
    if value in (0, 1):
        # The resamples would show no doubt at all.
        low, high = value - _no_doubt_limit(len(rates)), value + _no_doubt_limit(len(rates))
    else:
        random = _random(request.seed).for_pass_rate
        resampled = _resample(rates, _draw_tasks(len(rates), random), random)
        low, high = _limits(resampled, request.level)
    # A very low level could leave the pass rate just outside.
    interval = PassRateInterval(
        level=request.level, low=max(min(low, value), 0), high=min(max(high, value), 1)
    )
    return KnownPassRate(state="known", value=value, interval=interval)


def _variations(configs: Sequence[ConfigFigures]) -> list[GroupVariation]:
    """For each grouping, the config whose pass rate has the widest range. Of two that are equal it
    is the first, the baseline before the others."""
    widest: dict[str, GroupVariation] = {}
    for config in configs:
        rates: dict[str, list[GroupPassRate]] = {}
        for group in config.groups:
            if group.pass_rate.state == "known":
                rate = GroupPassRate(group=group.group, pass_rate=group.pass_rate.value)
                rates.setdefault(group.grouping, []).append(rate)
        for grouping, of_groups in rates.items():
            highest = max(of_groups, key=lambda rate: rate.pass_rate)
            lowest = min(of_groups, key=lambda rate: rate.pass_rate)
            difference = highest.pass_rate - lowest.pass_rate
            # Rates that are equal on paper can differ in their last digits.
            if difference > (widest[grouping].difference if grouping in widest else 0) + 1e-9:
                widest[grouping] = GroupVariation(
                    grouping=grouping,
                    config=config.config,
                    highest=highest,
                    lowest=lowest,
                    difference=difference,
                )
    return list(widest.values())


def _count(
    trials: Sequence[ComparedTrial], request: ComparisonRequest | RunFiguresRequest
) -> _Count:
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
    if comparison.reference in request.shared_memory or comparison.config in request.shared_memory:
        rules.append(
            SharedMemory(
                rule="shared_memory",
                fix="Run again without shared memory so the trials are independent.",
            )
        )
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
        (comparison.reference, [task.baseline for task in comparison.tasks]),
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
        what = "a verdict for this group" if comparison.group else "this comparison"
        fix = f"Plan {what} in a new experiment, before it runs."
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


class _Random(NamedTuple):
    """The random numbers of each part of the answer. None depends on how many another takes."""

    for_interval: np.random.Generator
    for_test: np.random.Generator
    for_figures: np.random.Generator
    for_pass_rate: np.random.Generator


def _random(seed: int) -> _Random:
    """Every comparison and config starts from the same seed, so none depends on which others there
    are."""
    return _Random(*np.random.default_rng(seed).spawn(4))


def _interval(tasks: Sequence[TaskDifference], level: float, seed: int) -> Interval:
    """A bootstrap over tasks, then over the scored trials within each task drawn."""
    if all(task.difference == 0 for task in tasks):
        # The resamples would show no doubt at all.
        limit = _no_doubt_limit(len(tasks))
        return Interval(level=level, low=-limit, high=limit)
    random = _random(seed).for_interval
    drawn = _draw_tasks(len(tasks), random)
    baseline = _resample([task.baseline for task in tasks], drawn, random)
    config = _resample([task.config for task in tasks], drawn, random)
    low, high = _limits(config - baseline, level)
    return Interval(level=level, low=low, high=high)


def _no_doubt_limit(tasks: int) -> float:
    """How far a limit is from a figure that comes out the same in every resample."""
    return min(3 / tasks, 1)


def _draw_tasks(tasks: int, random: np.random.Generator) -> NDArray[np.int64]:
    """Which tasks each resample is of, a row for each."""
    return random.integers(tasks, size=(RESAMPLES, tasks))


def _resample(
    rates: Sequence[TaskPassRate], drawn: NDArray[np.int64], random: np.random.Generator
) -> NDArray[np.float64]:
    """The pass rate of each task drawn, from a draw of its scored trials. Drawing trials with
    replacement passes as many of them as a binomial draw does."""
    scored = np.array([rate.scored for rate in rates])[drawn]
    return random.binomial(scored, np.array([rate.pass_rate for rate in rates])[drawn]) / scored


def _limits(resampled: NDArray[np.float64], level: float) -> tuple[float, float]:
    """The limits of the mean over the tasks of each resample."""
    outside = (1 - level) / 2
    low, high = np.quantile(resampled.mean(axis=1), (outside, 1 - outside))
    return float(low), float(high)


def _p_value(tasks: Sequence[TaskDifference], seed: int) -> float:
    """The paired permutation test on the differences of the tasks. With no task there is one
    arrangement, the observed one, and the p-value is 1."""
    random = _random(seed).for_test
    differences = np.array([[task.difference for task in tasks]])
    return float(permutation.p_values(differences, random)[0])


def _reliability(clean_tasks: list[bool], level: float) -> RunReliability | None:
    """Wilson limits over tasks, including the ones with no comparable scores."""
    if not clean_tasks:
        return None
    n, clean = len(clean_tasks), sum(clean_tasks)
    p = clean / n
    z = -NormalDist().inv_cdf((1 - level) / 2)
    center = (clean + z**2 / 2) / (n + z**2)
    radius = z * sqrt(n * p * (1 - p) + z**2 / 4) / (n + z**2)
    return RunReliability(
        clean=clean,
        total=n,
        value=p,
        interval=PassRateInterval(
            level=level,
            low=0 if clean == 0 else max(0, center - radius),
            high=1 if clean == n else min(1, center + radius),
        ),
    )


def run_figures(request: RunFiguresRequest) -> RunFiguresResult:
    def measures(name: str, tasks: list[RunTask]) -> RunMeasures:
        trials = [task.trials for task in tasks]
        return RunMeasures(
            id=name,
            pass_rate=_mean_pass_rate(trials, request),
            figures=_figures(trials, request),
        )

    agents: dict[str, list[RunTask]] = {}
    for task in request.tasks:
        agents.setdefault(task.agent, []).append(task)
    return RunFiguresResult(
        reliability=_reliability(request.clean_tasks, request.level),
        overall=measures("overall", request.tasks),
        by_agent=[measures(agent, tasks) for agent, tasks in agents.items()],
        by_task=[measures(t.task, [t]) for t in request.tasks],
    )
