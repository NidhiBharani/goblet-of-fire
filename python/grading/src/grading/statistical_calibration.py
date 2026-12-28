"""Feeds the comparison simulated results where the right answer is known (CMP-08).

Every simulated run goes through the comparison that a real experiment goes through, the rules that
stop a verdict included. So what is measured is the platform's own method and not a copy of it.
"""

from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from statistics import fmean

import numpy as np

from contracts import (
    CalibratedEffect,
    CalibrationPair,
    ComparedTask,
    ComparedTrial,
    ComparisonMethod,
    ComparisonOutcome,
    ComparisonRequest,
    ConfigTrials,
    IntervalCoverage,
    PlannedComparison,
    StatisticalCalibrationRequest,
    StatisticalCalibrationResult,
    TrueEffect,
    VerdictShares,
)
from grading import simulation
from grading.comparison import RESAMPLES, StoppingRule, comparison_outcomes

# A simulated trial has only a trial result: what it cost and took is in no verdict.
PASSED = ComparedTrial(result="passed", cost_usd=None, duration_ms=0, tokens=None)
FAILED = ComparedTrial(result="failed", cost_usd=None, duration_ms=0, tokens=None)


def calibrate(request: StatisticalCalibrationRequest) -> StatisticalCalibrationResult:
    return StatisticalCalibrationResult(
        effects=[_calibrated(request, effect) for effect in request.effects],
        runs=request.runs,
        method=ComparisonMethod(
            test="paired_permutation",
            correction="holm",
            comparisons=request.comparisons,
            resamples=RESAMPLES,
            seed=request.seed,
        ),
    )


def _calibrated(request: StatisticalCalibrationRequest, effect: TrueEffect) -> CalibratedEffect:
    runs = _simulated(request, effect)
    first = [comparisons[0] for comparisons in runs]
    gap = effect.config_pass_rate - effect.baseline_pass_rate
    # A changed config can be on either side of another planned comparison.
    changed = first[0].config
    unchanged = [
        [c for c in comparisons if not gap or changed not in (c.reference, c.config)]
        for comparisons in runs
    ]
    stopped_by: list[StoppingRule] = []
    for outcome in first:
        stopped_by.extend(rule for rule in outcome.stopped_by if rule not in stopped_by)
    return CalibratedEffect(
        effect=effect,
        verdicts=VerdictShares(
            better=fmean(outcome.verdict == "better" for outcome in first),
            worse=fmean(outcome.verdict == "worse" for outcome in first),
            inconclusive=fmean(outcome.verdict == "inconclusive" for outcome in first),
            no_verdict=fmean(outcome.verdict == "no_verdict" for outcome in first),
        ),
        any_false_verdict=fmean(
            any(outcome.verdict in ("better", "worse") for outcome in outcomes)
            for outcomes in unchanged
        )
        if unchanged[0]
        else None,
        interval=_coverage(first, gap),
        stopped_by=stopped_by,
    )


def _simulated(
    request: StatisticalCalibrationRequest, effect: TrueEffect
) -> list[list[ComparisonOutcome]]:
    """The comparisons of every simulated run. Only the config of the first has the effect."""
    # Each effect starts from the seed, so what it gives does not depend on the others asked for.
    random = np.random.default_rng(request.seed)
    before, after = effect.baseline_pass_rate, effect.config_pass_rate
    likeness = simulation.likeness(before, after, request.variation)
    size = (request.runs, request.tasks)
    pairs = request.pairs or [
        CalibrationPair(reference="baseline", config=f"config-{n}")
        for n in range(1, request.comparisons + 1)
    ]
    # Draw trials once per distinct run and reuse the same draws for every pair.
    names = list(dict.fromkeys(side for pair in pairs for side in (pair.reference, pair.config)))
    pass_rates = [after if name == pairs[0].config else before for name in names]
    passed = [
        simulation.passed(pass_rate, likeness, request.trials, size, random)
        for pass_rate in pass_rates
    ]
    seeds = random.integers(2**32, size=request.runs)

    def outcomes(run: int) -> list[ComparisonOutcome]:
        experiment = _experiment(
            request, pairs, names, [side[run].tolist() for side in passed], int(seeds[run])
        )
        return comparison_outcomes(experiment)

    # Nearly all the time goes to random draws, during which NumPy lets other threads run.
    with ThreadPoolExecutor() as threads:
        return list(threads.map(outcomes, range(request.runs)))


def _experiment(
    request: StatisticalCalibrationRequest,
    pairs: Sequence[CalibrationPair],
    names: Sequence[str],
    passed: Sequence[Sequence[int]],
    seed: int,
) -> ComparisonRequest:
    """One simulated run as the platform would send it, with every trial scored. For each config,
    the baseline first, it is given how many trials passed on each task."""

    def trials(count: int) -> list[ComparedTrial]:
        return [PASSED] * count + [FAILED] * (request.trials - count)

    return ComparisonRequest(
        baseline=names[0],
        comparisons=[
            PlannedComparison(reference=p.reference, config=p.config, planned_groups=[])
            for p in pairs
        ],
        tasks=[
            ComparedTask(
                task=f"task-{number}",
                main=True,
                groups=[],
                baseline=trials(baseline),
                configs=[
                    ConfigTrials(config=name, trials=trials(count))
                    for name, count in zip(names[1:], configs, strict=True)
                ],
            )
            for number, (baseline, *configs) in enumerate(zip(*passed, strict=True), start=1)
        ],
        level=request.level,
        minimum_difference=None,
        maximum_unscored=0,
        awaiting_diagnosis="count_as_failures",
        cancelled=False,
        exploratory=False,
        seed=seed,
    )


def _coverage(outcomes: Sequence[ComparisonOutcome], gap: float) -> IntervalCoverage:
    # Every trial is scored, so the main tasks always have figures.
    intervals = [outcome.main_tasks.interval for outcome in outcomes if outcome.main_tasks]
    return IntervalCoverage(
        level=fmean(interval.level for interval in intervals),
        # A limit that is the gap on paper can differ from it in its last digits.
        coverage=fmean(
            interval.low - 1e-9 <= gap <= interval.high + 1e-9 for interval in intervals
        ),
    )
