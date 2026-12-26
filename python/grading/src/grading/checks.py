"""Runs a task's checks on what a trial left behind."""

from typing import Literal

import regex

from contracts import (
    CheckResult,
    FileContentContains,
    FileContentEquals,
    FileExists,
    FinalAnswerContains,
    FinalAnswerEquals,
    FinalAnswerMatches,
    GradeRequest,
    GradeResult,
)

type FileContentCheck = FileContentEquals | FileContentContains
type FinalAnswerCheck = FinalAnswerEquals | FinalAnswerContains | FinalAnswerMatches
type Files = dict[str, str | None]

# A pattern can take longer than anyone would wait on the wrong text. It is stopped, so that one
# check cannot hold up the grading of every other trial.
PATTERN_SECONDS = 1.0


def grade(request: GradeRequest) -> GradeResult:
    """One result per check, in order. The task passes only when every check passes."""
    files = {file.path: file.content for file in request.files}
    results: list[CheckResult] = []
    for check in request.checks:
        match check:
            case FileExists():
                result = _file_exists(check, files)
            case FileContentEquals() | FileContentContains():
                result = _file_content(check, files)
            case FinalAnswerEquals() | FinalAnswerContains() | FinalAnswerMatches():
                result = _final_answer(check, request.final_answer)
        results.append(result)
    return GradeResult(passed=all(result.outcome == "passed" for result in results), checks=results)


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
