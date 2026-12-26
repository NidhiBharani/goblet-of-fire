# Tasks are the unit of analysis, not trials

The measure is pass rate per task. Repeated trials of one task are never treated as extra tasks: the interval comes from resampling tasks and then trials within each task, and the verdict from a paired permutation test over per-task differences, corrected with the Holm method when there are several comparisons. Treating all trials as independent would give narrower intervals and more verdicts, and they would be wrong, because trials of the same task are correlated.

## Consequences

More trials per task narrow the interval only a little. More tasks narrow it most. A verdict needs at least 10 main tasks.
