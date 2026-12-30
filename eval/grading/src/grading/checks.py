"""Runs a task's checks on what a trial left behind."""

import hashlib
import json
from fractions import Fraction
from typing import Literal

import regex
from pydantic import JsonValue

from contracts import (
    AggregateRequest,
    CheckResult,
    FileAbsent,
    FileContentContains,
    FileContentEquals,
    FileExists,
    FileJsonEquals,
    FinalAnswerContains,
    FinalAnswerEquals,
    FinalAnswerMatches,
    GradeRequest,
    GradeResult,
    OnlyChanged,
    OutputFile,
    ScorePart,
    UnitTests,
    Weighted,
)
from grading.scoring import assessment_score, earned_weight, weighted_score

type FileContentCheck = FileContentEquals | FileContentContains
type FinalAnswerCheck = FinalAnswerEquals | FinalAnswerContains | FinalAnswerMatches
type Files = dict[str, str | None]

# A pattern can take longer than anyone would wait on the wrong text. It is stopped, so that one
# check cannot hold up the grading of every other trial.
PATTERN_SECONDS = 1.0


def grade(request: GradeRequest) -> GradeResult:
    """One result per check, in order, with the arithmetic beside it."""
    files = {file.path: file.content for file in request.files}
    results: list[CheckResult] = []
    for check in request.checks:
        match check:
            case FileAbsent():
                there = check.path in files
                found = "Present" if there else "Absent"
                result = _state(check.name, check.path, "Absent", found, same=not there)
            case OnlyChanged():
                before = {f.path: f for f in request.starting_files}
                after = {f.path: f for f in request.files}
                changed = {
                    p
                    for p in after.keys() | before.keys()
                    if p not in after or p not in before or not _same_file(before[p], after[p])
                }
                unexpected = sorted(changed.difference(p.root for p in check.paths))
                result = _state(
                    check.name,
                    "Unexpected changes",
                    "[]",
                    json.dumps(unexpected),
                    same=not unexpected,
                )
            case FileJsonEquals():
                result = _json_value(check, files)
            case UnitTests():
                run = next((r for r in request.test_runs if r.name == check.name), None)
                status = run.exit_code if run else None
                result = CheckResult(
                    name=check.name,
                    looked_at=check.command,
                    expected="Exit code 0",
                    found=run.output if run else None,
                    outcome="could_not_run"
                    if status is None
                    else "passed"
                    if status == 0
                    else "failed",
                    message="Tests could not run." if status is None else f"Exit code {status}.",
                )
            case FileExists():
                result = _file_exists(check, files)
            case FileContentEquals() | FileContentContains():
                result = _file_content(check, files)
            case FinalAnswerEquals() | FinalAnswerContains() | FinalAnswerMatches():
                result = _final_answer(check, request.final_answer)
        results.append(result)
    parts = [
        ScorePart(
            name=c.name,
            weight=c.weight,
            required=c.required,
            earned=c.weight if r.outcome == "passed" else 0,
        )
        for c, r in zip(request.checks, results, strict=True)
    ]
    rule = request.scoring
    mark = rule.passMark if isinstance(rule, Weighted) else 100
    rubric = request.rubric_result
    score, rubric_part = assessment_score(parts, rubric, rule)
    if rubric_part:
        parts.append(rubric_part)
    passed = all(r.outcome == "passed" for r in results)
    if rubric:
        passed = passed and rubric.passed
        if not results:
            mark = rubric.pass_mark
    if isinstance(rule, Weighted):
        mark = rule.passMark
        passed = (
            score >= Fraction(str(mark))
            and (rubric is None or rubric.required_met)
            and all(p.earned or not p.required for p in parts)
            and all(r.outcome != "could_not_run" for r in results)
        )
    return GradeResult(
        passed=passed,
        rubric_result=rubric,
        checks=results,
        parts=parts,
        score=float(score),
        pass_mark=mark,
        scoring=rule,
        test_runs=request.test_runs,
    )


def _same_file(before: OutputFile, after: OutputFile) -> bool:
    """A file can cross the aggregate text limit without a change to its bytes."""
    if before.content is not None and after.content is not None:
        return before.content == after.content

    def digest(file: OutputFile) -> str | None:
        return (
            hashlib.sha256(file.content.encode()).hexdigest()
            if file.content is not None
            else file.sha256
        )

    original = digest(before)
    return original is not None and original == digest(after)


def _state(name: str, path: str, expected: str, found: str | None, *, same: bool) -> CheckResult:
    return CheckResult(
        name=name,
        looked_at=path,
        expected=expected,
        found=found,
        outcome="passed" if same else "failed",
        message="Matches." if same else "Does not match.",
    )


def _json_value(check: FileJsonEquals, files: Files) -> CheckResult:
    found, same = None, False
    try:
        value: JsonValue = json.loads(files.get(check.path) or "")
        for token in check.pointer.split("/")[1:]:
            key = token.replace("~1", "/").replace("~0", "~")
            if (
                isinstance(value, list)
                and key.isascii()
                and key.isdecimal()
                and str(int(key)) == key
            ):
                value = value[int(key)]
            elif isinstance(value, dict):
                value = value[key]
            else:
                raise KeyError(key)
        found = json.dumps(value, sort_keys=True, allow_nan=False)
        same = _same_json(value, check.expected)
    except ValueError, KeyError, IndexError, RecursionError:
        pass
    return _state(
        check.name,
        check.path + "#" + check.pointer,
        json.dumps(check.expected, sort_keys=True),
        found,
        same=same,
    )


def _same_json(one: JsonValue, other: JsonValue) -> bool:
    """Whether two values are equal in JSON, where 2 is 2.0 and, unlike in Python, 1 is not true."""
    match one, other:
        case dict(), dict():
            return one.keys() == other.keys() and all(_same_json(one[k], other[k]) for k in one)
        case list(), list():
            return len(one) == len(other) and all(map(_same_json, one, other, strict=True))
        case _:
            return isinstance(one, bool) == isinstance(other, bool) and one == other


def _file_exists(check: FileExists, files: Files) -> CheckResult:
    there = check.path in files
    return CheckResult(
        name=check.name,
        looked_at=check.path,
        expected="The file exists",
        found="The file exists" if there else None,
        outcome="passed" if there else "failed",
        message="The file is there." if there else "The file is not there.",
    )


def _file_content(check: FileContentCheck, files: Files) -> CheckResult:
    there = check.path in files
    return _text(
        check,
        looked_at=check.path,
        subject="The file",
        text=files.get(check.path),
        no_text="The file is there but is not text." if there else "The file is not there.",
    )


def _final_answer(check: FinalAnswerCheck, final_answer: str | None) -> CheckResult:
    return _text(
        check,
        looked_at="The final answer",
        subject="The final answer",
        text=final_answer,
        no_text="The trial left no final answer.",
    )


def _text(
    check: FileContentCheck | FinalAnswerCheck,
    *,
    looked_at: str,
    subject: str,
    text: str | None,
    no_text: str,
) -> CheckResult:
    """A check that compares a text. With no text it fails, unless it could never have run."""
    outcome: Literal["passed", "failed", "could_not_run"]
    match check:
        case FileContentEquals() | FinalAnswerEquals():
            expected = check.expected
            outcome = "passed" if text == expected else "failed"
            verb = "is" if outcome == "passed" else "is not"
            message = f"{subject} {verb} exactly the expected text."
        case FileContentContains() | FinalAnswerContains():
            expected = check.expected
            outcome = "passed" if text is not None and expected in text else "failed"
            verb = "contains" if outcome == "passed" else "does not contain"
            message = f"{subject} {verb} the expected text."
        case FinalAnswerMatches():
            expected = check.pattern
            try:
                pattern = regex.compile(expected)
                outcome = "passed" if text is not None and _found(pattern, text) else "failed"
                verb = "matches" if outcome == "passed" else "does not match"
                message = f"{subject} {verb} the pattern."
            except regex.error as error:
                outcome = "could_not_run"
                message = f"The pattern is not valid: {error}."
            except TimeoutError:
                outcome = "could_not_run"
                message = "The pattern took too long to match."
    if text is None and outcome == "failed":
        message = no_text
    return CheckResult(
        name=check.name,
        looked_at=looked_at,
        expected=expected,
        found=text,
        outcome=outcome,
        message=message,
    )


def _found(pattern: regex.Pattern[str], text: str) -> bool:
    return pattern.search(text, timeout=PATTERN_SECONDS, concurrent=True) is not None


def _stored_score(grade: GradeResult) -> Fraction:
    """The optional rubric follows all the check parts. Its marks determine its exact credit."""
    checks = grade.parts[: len(grade.checks)]
    if grade.assessments or not (checks or grade.rubric_result):
        return Fraction(str(grade.score))
    score, _ = assessment_score(checks, grade.rubric_result, grade.scoring)
    return score


def aggregate(request: AggregateRequest) -> GradeResult:
    """Keep assessment arithmetic beside the one result the Trial contributes."""
    rows = request.assessments
    scores = [_stored_score(row.grade) if row.grade else Fraction() for row in rows]
    parts = [
        ScorePart(
            name=f"Step {row.step}" if row.step else "Task",
            weight=row.weight,
            required=row.required,
            earned=earned_weight(row.weight, percentage),
        )
        for row, percentage in zip(rows, scores, strict=True)
    ]
    score = weighted_score((p.weight, s) for p, s in zip(parts, scores, strict=True))
    grades = [row.grade for row in rows if row.grade]
    stop = next(
        (
            row.step
            for row in rows
            if row.status == "budget_reached"
            or (row.stop_on_failure and row.grade and not row.grade.passed)
        ),
        None,
    )
    if len(rows) == 1 and grades:
        # No second assessment to combine. The author's own rule and pass mark apply.
        return grades[0].model_copy(
            update={
                "assessments": rows,
                "stopped_at": stop,
                "passed": grades[0].passed and not stop,
            }
        )
    passed = (
        score >= Fraction(str(request.pass_mark))
        and all(p.earned or not p.required for g in grades for p in g.parts)
        and all(g.rubric_result is None or g.rubric_result.required_met for g in grades)
        and stop is None
        and all(row.grade and (row.grade.passed or not row.required) for row in rows)
        and all(c.outcome != "could_not_run" for g in grades for c in g.checks)
    )
    return GradeResult(
        assessments=rows,
        stopped_at=stop,
        passed=passed,
        score=float(score),
        pass_mark=request.pass_mark,
        scoring=Weighted(rule="weighted", passMark=request.pass_mark, rubricWeight=0),
        parts=parts,
        checks=[check for g in grades for check in g.checks],
        test_runs=[run for g in grades for run in g.test_runs],
        rubric_result=grades[0].rubric_result if len(grades) == 1 else None,
    )
