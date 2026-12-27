"""The paired permutation test of docs/prd/rules.md, Verdict method, step 6.

A comparison applies it to its own differences and the planner to simulated ones, so both ask the
same thing of a difference.
"""

import numpy as np
from numpy.typing import NDArray

# Up to this many tasks the test tries every arrangement of signs, above it a random choice.
MOST_TASKS_FOR_EVERY_ARRANGEMENT = 20
RANDOM_ARRANGEMENTS = 10_000


def p_values(differences: NDArray[np.float64], random: np.random.Generator) -> NDArray[np.float64]:
    """Two-sided, on the mean. Each row holds one comparison's differences, a column for each task.

    With a random choice of arrangements every row is held to the same ones.
    """
    # Sums that are equal on paper can differ in their last digits.
    observed = np.abs(differences.sum(axis=1)) - 1e-9
    tasks = differences.shape[1]
    if tasks <= MOST_TASKS_FOR_EVERY_ARRANGEMENT:
        shares = [_share_as_far(*pair) for pair in zip(differences, observed, strict=True)]
        return np.array(shares)
    signs = random.choice((-1.0, 1.0), size=(RANDOM_ARRANGEMENTS, tasks))
    as_far = np.count_nonzero(np.abs(signs @ differences.T) >= observed, axis=0)
    # A random choice may miss the observed arrangement, so it is counted beside them.
    return (as_far + 1) / (RANDOM_ARRANGEMENTS + 1)


def _share_as_far(differences: NDArray[np.float64], observed: float) -> float:
    """The share of all arrangements at least as far from zero as the observed one.

    Every arrangement is one of the first half of the tasks with one of the second. For each of the
    first, sorting the second shows how many of the sums fall short without adding them all up.
    """
    half = len(differences) // 2
    first = _sums(differences[:half])
    second = np.sort(_sums(differences[half:]))
    short = np.searchsorted(second, observed - first, side="left") - np.searchsorted(
        second, -observed - first, side="right"
    )
    return 1 - int(np.maximum(short, 0).sum()) / 2 ** len(differences)


def _sums(differences: NDArray[np.float64]) -> NDArray[np.float64]:
    """The sum of every arrangement of signs."""
    sums = np.zeros(1)
    for difference in differences:
        sums = np.concatenate((sums + difference, sums - difference))
    return sums
