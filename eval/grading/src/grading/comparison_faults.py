"""What a comparison request must also hold to, and JSON Schema cannot say."""

from collections.abc import Iterator
from typing import TypedDict

from contracts import ComparisonRequest


class Fault(TypedDict):
    loc: tuple[str | int, ...]
    msg: str
    type: str


def faults(request: ComparisonRequest) -> list[Fault]:
    return list(_in_the_plan(request)) or list(_in_the_tasks(request))


def _in_the_plan(request: ComparisonRequest) -> Iterator[Fault]:
    groups = [group for task in request.tasks for group in task.groups]
    pairs: set[frozenset[str]] = set()
    for index, planned in enumerate(request.comparisons):
        at = ("body", "comparisons", index)
        pair = frozenset((planned.reference or request.baseline, planned.config))
        if len(pair) != 2 or pair in pairs:
            msg = "A comparison needs two different configs in a pair used only once"
            yield Fault(loc=(*at, "config"), msg=msg, type="config_repeated")
        pairs.add(pair)
        if request.exploratory and planned.planned_groups:
            msg = "An exploratory request has no planned verdict"
            yield Fault(loc=(*at, "planned_groups"), msg=msg, type="exploratory")
        for place, group in enumerate(planned.planned_groups):
            loc = (*at, "planned_groups", place)
            if group not in groups:
                yield Fault(loc=loc, msg="No task is in this group", type="group_unknown")
            if group in planned.planned_groups[:place]:
                # It would count twice in the correction.
                msg = "This group is already in the list"
                yield Fault(loc=loc, msg=msg, type="group_repeated")


def _in_the_tasks(request: ComparisonRequest) -> Iterator[Fault]:
    configs = {
        side
        for planned in request.comparisons
        for side in (planned.reference or request.baseline, planned.config)
    }
    compared = sorted(configs - {request.baseline})
    seen: set[str] = set()
    for index, task in enumerate(request.tasks):
        at = ("body", "tasks", index)
        if task.task in seen:
            # Its trials would count as one more task.
            msg = "This task is already in the list"
            yield Fault(loc=(*at, "task"), msg=msg, type="task_repeated")
        seen.add(task.task)
        if sorted(side.config for side in task.configs) != compared:
            msg = "A task needs the trials of each config compared, once"
            yield Fault(loc=(*at, "configs"), msg=msg, type="configs_differ")
        if request.cancelled:
            continue
        msg = "Only a cancelled experiment can have no trials here"
        if not task.baseline:
            yield Fault(loc=(*at, "baseline"), msg=msg, type="no_trials")
        for place, side in enumerate(task.configs):
            if not side.trials:
                loc = (*at, "configs", place, "trials")
                yield Fault(loc=loc, msg=msg, type="no_trials")
