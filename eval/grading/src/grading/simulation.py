"""Draws the trials of simulated runs whose true pass rates are known.

The planner and the statistical calibration draw them alike, so both mean the same by a design.
"""

import numpy as np
from numpy.typing import NDArray


def likeness(before: float, after: float, variation: float) -> float:
    """How alike the trials of one task are, from 0 to 1, when the change varies this much.

    The two sides vary apart from each other, each by its share of the variation of the change.
    """
    chance = before * (1 - before) + after * (1 - after)
    return min(variation**2 / chance, 1) if chance else 0


def passed(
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
