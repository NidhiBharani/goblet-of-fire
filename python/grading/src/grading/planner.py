"""Says how many main tasks and trials it takes to tell two pass rates apart (CMP-06).

The answer comes from simulated runs of the platform's own test. The formulas of the Run size sheet
(docs/prd/run-size.md) stand beside it.
"""

from bisect import bisect_left
from collections.abc import Iterator
from math import ceil, isclose, sqrt
from statistics import NormalDist
from typing import Literal

import numpy as np
from numpy.typing import NDArray

from contracts import (
    DetectableGap,
    SampleSizeApproximation,
    SampleSizeMethod,
    SampleSizeRequest,
    SampleSizeResult,
    SimulatedSampleSize,
)
from grading.permutation import p_values

# The share of runs that must find the gap.
POWER = 0.8

# As many as the simulated power table of the Run size sheet. The standard error of a share of 0.8
# is then sqrt(0.8 x 0.2 / 1,500) = 0.01.
RUNS = 1_500

# With fewer main tasks there is no verdict (docs/prd/rules.md, Verdict method, step 9).
FEWEST_TASKS = 10

# The contract lets a plan have no more than this either.
MOST_TASKS = 2_000


def plan(request: SampleSizeRequest) -> SampleSizeResult:
    return SampleSizeResult(
        trials_to_run=request.tasks * request.trials * request.configs,
        simulated=_simulated(request),
        approximation=_approximation(request),
        method=SampleSizeMethod(
            test="paired_permutation",
            power=POWER,
            runs=RUNS,
            most_tasks=MOST_TASKS,
            seed=request.seed,
        ),
    )


def _simulated(request: SampleSizeRequest) -> SimulatedSampleSize:
    if _equal(request):
        return SimulatedSampleSize(
            main_tasks="no_gap", tasks_required="no_gap", detectable_gap=None
        )
    before, after = request.baseline_pass_rate, request.expected_pass_rate
    required = _tasks_required(request, before, after)
    if required is not None and required <= request.tasks:
        return SimulatedSampleSize(
            main_tasks="sufficient", tasks_required=required, detectable_gap=None
        )
    return SimulatedSampleSize(
        main_tasks="too_few",
        tasks_required="too_many" if required is None else required,
        detectable_gap=_detectable_gap(request),
    )


def _equal(request: SampleSizeRequest) -> bool:
    return isclose(request.baseline_pass_rate, request.expected_pass_rate, abs_tol=1e-9)


def _detectable_gap(request: SampleSizeRequest) -> DetectableGap | None:
    """The smallest gap the plan's tasks are enough for, when they are too few for the one asked."""
    before = request.baseline_pass_rate
    asked = request.expected_pass_rate - before
    # From 95% there are only 5 points up. A plan that needs more could still detect a fall.
    onward = (1 - before, 1) if asked > 0 else (before, -1)
    back = (before, -1) if asked > 0 else (1 - before, 1)
    beyond = abs(asked)
    for room, way in (onward, back):
        points = [point / 100 for point in range(1, 100) if beyond < point / 100 < room]
        gaps = [*points, room] if room > beyond else []
        rates = [min(max(round(before + way * gap, 10), 0), 1) for gap in gaps]
        if rates and _enough(request, before, rates[-1]):
            smallest = bisect_left(rates, True, key=lambda rate: _enough(request, before, rate))
            rate = rates[smallest]
            return DetectableGap(pass_rate=rate, difference=round(rate - before, 10))
        # Whatever is found the other way is then no smaller, so more tasks never make it larger.
        beyond = max(beyond, room)
    return None


def _enough(request: SampleSizeRequest, before: float, after: float) -> bool:
    """Whether the plan has the tasks required, without closing in further than that takes."""
    for too_few, enough in _narrowed(request, before, after):
        if request.tasks <= too_few:
            return False
        if enough is not None and enough <= request.tasks:
            return True
    return False


def _tasks_required(request: SampleSizeRequest, before: float, after: float) -> int | None:
    """The fewest main tasks that find the gap often enough, or None above the most tried."""
    *_, (_, enough) = _narrowed(request, before, after)
    return enough


def _narrowed(
    request: SampleSizeRequest, before: float, after: float
) -> Iterator[tuple[int, int | None]]:
    """Closes in on the tasks required: a number that is too few, and one that is enough once known.

    It doubles the tasks until they are enough, then halves what is left between.
    """
    too_few, enough = FEWEST_TASKS - 1, None
    tasks = FEWEST_TASKS
    while enough is None and too_few < MOST_TASKS:
        yield too_few, enough
        if _finds(request, before, after, tasks):
            enough = tasks
        else:
            too_few, tasks = tasks, min(2 * tasks, MOST_TASKS)
    yield too_few, enough
    while enough is not None and enough - too_few > 1:
        tasks = (too_few + enough) // 2
        if _finds(request, before, after, tasks):
            enough = tasks
        else:
            too_few = tasks
        yield too_few, enough


def _finds(request: SampleSizeRequest, before: float, after: float, tasks: int) -> bool:
    """Whether enough simulated runs with this many main tasks give the gap its verdict."""
    # A number of tasks always meets the same luck. So a higher bar can only find the gap less
    # often, and more comparisons never lower the tasks required.
    random = np.random.default_rng((request.seed, tasks))
    # The two vary apart from each other, each by its share of the variation of the change.
    chance = before * (1 - before) + after * (1 - after)
    likeness = min(request.variation**2 / chance, 1) if chance else 0
    size = (RUNS, tasks)
    baseline = _passed(before, likeness, request.trials, size, random)
    config = _passed(after, likeness, request.trials, size, random)
    differences = (config - baseline) / request.trials
    # The strictest step of the Holm method, as if the other comparisons found nothing.
    bar = (1 - request.level) / request.comparisons
    found = p_values(differences, random) < bar
    right_way = differences.sum(axis=1) * (after - before) > 0
    return bool(np.mean(found & right_way) >= POWER)


def _passed(
    pass_rate: float,
    likeness: float,
    trials: int,
    size: tuple[int, int],
    random: np.random.Generator,
) -> NDArray[np.int64]:
    """How many trials pass on each task of each run, when tasks have pass rates of their own.

    A task's pass rate is drawn from a beta distribution, which stays between 0 and 1 and keeps the
    mean asked for. Its variance is the likeness x the most that this mean allows: at 0 every task
    has the mean, and at 1 every task always passes or always fails.
    """
    if likeness == 0 or pass_rate in (0, 1):
        return random.binomial(trials, pass_rate, size)
    if likeness == 1:
        return trials * random.binomial(1, pass_rate, size)
    spread = 1 / likeness - 1
    rates = random.beta(pass_rate * spread, (1 - pass_rate) * spread, size)
    return random.binomial(trials, rates)


def _approximation(request: SampleSizeRequest) -> SampleSizeApproximation:
    """The formulas of the workbook's Run size sheet, docs/prd/run-size.md."""
    before, after = request.baseline_pass_rate, request.expected_pass_rate
    gap = 0 if _equal(request) else abs(after - before)
    chance = before * (1 - before) + after * (1 - after)
    z = NormalDist().inv_cdf(1 - (1 - request.level) / (2 * request.comparisons))
    # 0.84 is the sheet's figure for finding the gap 80% of the time.
    reach = z + 0.84

    def variance(trials: int, variation: float) -> float:
        return chance / trials + variation**2

    def tasks_required(trials: int, variation: float) -> int | Literal["no_gap"]:
        return ceil(reach**2 * variance(trials, variation) / gap**2) if gap else "no_gap"

    half_width = None
    detectable = False
    if request.tasks:
        error = sqrt(variance(request.trials, request.variation) / request.tasks)
        half_width = z * error
        detectable = gap > 0 and reach * error <= gap
    return SampleSizeApproximation(
        interval_half_width=half_width,
        detectable=detectable,
        tasks_required=tasks_required(request.trials, request.variation),
        tasks_required_with_twice_the_trials=tasks_required(2 * request.trials, request.variation),
        tasks_required_with_half_the_variation=tasks_required(
            request.trials, request.variation / 2
        ),
        largest_hidden_difference=3 / request.tasks if request.tasks else None,
    )
