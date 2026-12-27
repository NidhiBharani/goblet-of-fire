"""What the trials of one config cost and took, beside a verdict that they never change.

They are the secondary figures of docs/prd/rules.md, Verdict method.
"""

from collections.abc import Iterator, Sequence

import numpy as np
from numpy.typing import NDArray

from contracts import (
    ComparedTrial,
    FigureInterval,
    KnownFigure,
    MissingFigure,
    SecondaryFigures,
)

# So many resamples are held in memory at once.
BATCH = 1_000


def work_out(
    tasks: Sequence[Sequence[ComparedTrial]],
    level: float,
    resamples: int,
    random: np.random.Generator,
) -> SecondaryFigures:
    """The figures over the scored trials of each task. A trial counts the same whichever task it is
    of. Only the interval looks at the tasks: it resamples them, then the trials within each."""
    tasks = [trials for trials in tasks if trials]
    trials = [trial for of_task in tasks for trial in of_task]
    if not trials:
        none = MissingFigure(state="missing", reason="no_scored_trial")
        return SecondaryFigures(
            trials=0,
            cost_per_trial_usd=none,
            cost_per_passed_task_usd=none,
            median_duration_ms=none,
            tokens_per_trial=none,
        )
    sizes = np.array([len(of_task) for of_task in tasks])
    observed = _figures(trials, np.ones((1, len(trials)), dtype=np.int64))[:, 0]
    resampled = np.concatenate(
        [_figures(trials, drawn) for drawn in _resamples(sizes, resamples, random)], axis=1
    )

    def known(figure: int) -> KnownFigure:
        value = float(observed[figure])
        interval = _interval(value, resampled[figure], level)
        return KnownFigure(state="known", value=value, interval=interval)

    unknown = MissingFigure(state="missing", reason="unknown")
    cost_known = all(trial.cost_usd is not None for trial in trials)
    if not any(trial.result == "passed" for trial in trials):
        per_passed_task = MissingFigure(state="missing", reason="no_passed_trial")
    else:
        per_passed_task = known(1) if cost_known else unknown
    return SecondaryFigures(
        trials=len(trials),
        cost_per_trial_usd=known(0) if cost_known else unknown,
        cost_per_passed_task_usd=per_passed_task,
        median_duration_ms=known(2),
        tokens_per_trial=known(3) if all(trial.tokens is not None for trial in trials) else unknown,
    )


def _resamples(
    sizes: NDArray[np.int64], resamples: int, random: np.random.Generator
) -> Iterator[NDArray[np.int64]]:
    """In batches, how often each resample draws each trial: a row for each resample, a column for
    each trial. A task drawn brings as many trials as it has."""
    trials = int(sizes.sum())
    first = np.cumsum(sizes) - sizes
    for start in range(0, resamples, BATCH):
        rows = min(BATCH, resamples - start)
        tasks = random.integers(len(sizes), size=(rows, len(sizes)))[..., np.newaxis]
        drawn = random.integers(sizes[tasks], size=(rows, len(sizes), int(sizes.max())))
        place = np.arange(rows)[:, np.newaxis, np.newaxis] * trials + first[tasks] + drawn
        needed = np.arange(sizes.max()) < sizes[tasks]
        yield np.bincount(place[needed], minlength=rows * trials).reshape(rows, trials)


def _figures(trials: Sequence[ComparedTrial], times: NDArray[np.int64]) -> NDArray[np.float64]:
    """For each row, which says how many times each trial counts: the cost per trial, the cost for
    each that passed, the median duration and the tokens per trial. What is not known counts as zero
    here, and `work_out` gives no figure that it is part of."""
    each = [
        (1, trial.result == "passed", trial.cost_usd or 0, trial.tokens or 0) for trial in trials
    ]
    count, passed, cost, tokens = (times.astype(np.float64) @ np.array(each)).T
    durations = np.array([trial.duration_ms for trial in trials])
    shortest_first = np.argsort(durations)
    up_to = np.cumsum(times[:, shortest_first], axis=1)
    # The two in the middle are the same one when the count is odd.
    middle = [
        durations[shortest_first][np.argmax(up_to > place[:, np.newaxis], axis=1)]
        for place in ((count - 1) // 2, count // 2)
    ]
    # With no passed trial no cost is enough for one, not even when the trials cost nothing.
    per_passed = np.divide(cost, passed, out=np.full_like(cost, np.inf), where=passed > 0)
    return np.stack((cost / count, per_passed, np.mean(middle, axis=0), tokens / count))


def _interval(value: float, resampled: NDArray[np.float64], level: float) -> FigureInterval:
    outside = (1 - level) / 2
    # Between two resamples without a passed trial there is no number.
    with np.errstate(invalid="ignore"):
        low, high = np.quantile(resampled, (outside, 1 - outside))
    # A very low level, or the last digits of a sum, could leave the figure just outside.
    return FigureInterval(
        level=level,
        low=float(np.fmin(low, value)),
        high=float(max(high, value)) if np.isfinite(high) else None,
    )
