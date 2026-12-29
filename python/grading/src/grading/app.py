from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from typing import Literal

import regex
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from contracts import (
    AggregateRequest,
    ComparisonRequest,
    ComparisonResult,
    GradeRequest,
    GradeResult,
    JudgeAgreementRequest,
    JudgeAgreementResult,
    JudgeMarksRequest,
    JudgeRequest,
    JudgeResult,
    RubricResult,
    RunFiguresRequest,
    RunFiguresResult,
    SampleSizeRequest,
    SampleSizeResult,
    StatisticalCalibrationRequest,
    StatisticalCalibrationResult,
)
from grading import checks, comparison, comparison_faults, judge, planner, statistical_calibration


class Health(BaseModel):
    status: Literal["ok"] = "ok"


class Fault(BaseModel):
    loc: list[str | int]
    msg: str
    type: str


app = FastAPI(title="Grading service")


@app.exception_handler(RequestValidationError)
def refuse(_: Request, refusal: RequestValidationError) -> JSONResponse:
    """Names each field at fault in FastAPI's own shape, without the trial's output it would add."""
    faults: list[Fault] = []
    for error in refusal.errors():
        # Pydantic blames the whole check when its type is unknown or missing.
        discriminator = error.get("ctx", {}).get("discriminator")
        field = (discriminator.strip("'"),) if discriminator else ()
        faults.append(Fault(loc=[*error["loc"], *field], msg=error["msg"], type=error["type"]))
    return JSONResponse({"detail": [fault.model_dump() for fault in faults]}, status_code=422)


@app.get("/health")
def health() -> Health:
    return Health()


@app.post("/grade")
def grade(request: GradeRequest) -> GradeResult:
    if not request.checks and not request.rubric_result:
        raise RequestValidationError(
            [dict(loc=("body", "checks"), msg="Give a check or rubric.", type="missing")]
        )
    return checks.grade(request)


@app.post("/aggregate")
def aggregate(request: AggregateRequest) -> GradeResult:
    result = checks.aggregate(request)
    for position, row in enumerate(request.assessments, 1):
        task = row.step is None
        skipped = bool(result.stopped_at and not task and position > result.stopped_at)
        if (
            (task and (position == 1 or position != len(request.assessments)))
            or (not task and row.step != position)
            or skipped != (row.status == "skipped")
            or skipped != (row.grade is None)
            or (row.grade and row.grade.assessments)
        ):
            raise RequestValidationError(
                [
                    dict(
                        loc=("body", "assessments", position - 1),
                        msg="The assessment does not match the executed steps.",
                        type="value_error",
                    )
                ]
            )
    return result


@app.post("/judge")
def mark(request: JudgeRequest) -> JudgeResult:
    return judge.judge(request)


@app.post("/judge-marks")
def verify_marks(request: JudgeMarksRequest) -> RubricResult:
    try:
        return judge.verify_marks(request)
    except judge.InvalidMarksError as error:
        raise RequestValidationError(
            [dict(loc=("body", *error.location), msg=str(error), type="value_error")]
        ) from error


@app.post("/judge-agreement")
def agreement(request: JudgeAgreementRequest) -> JudgeAgreementResult:
    return judge.agreement(request)


@app.post("/compare")
def compare(request: ComparisonRequest) -> ComparisonResult:
    if faults := comparison_faults.faults(request):
        raise RequestValidationError(faults)
    return comparison.compare(request)


@app.post("/sample-size")
def sample_size(request: SampleSizeRequest) -> SampleSizeResult:
    return planner.plan(request)


@app.post("/statistical-calibration")
def calibrate(request: StatisticalCalibrationRequest) -> StatisticalCalibrationResult:
    if request.pairs:
        pairs = {frozenset((pair.reference, pair.config)) for pair in request.pairs}
        if (
            request.comparisons != len(request.pairs)
            or len(pairs) != len(request.pairs)
            or any(len(pair) != 2 for pair in pairs)
        ):
            raise RequestValidationError(
                [
                    dict(
                        loc=("body", "pairs"),
                        msg="Give one distinct pair per comparison.",
                        type="pairs",
                    )
                ]
            )
    # In a process of its own, for as long as it takes. A pattern check counts the processor time of
    # its whole process, so beside this work it would be stopped long before its time is up.
    with ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn")) as process:
        return process.submit(statistical_calibration.calibrate, request).result()


class Patterns(BaseModel):
    patterns: list[str]


@app.post("/patterns")
def invalid_patterns(request: Patterns) -> list[int]:
    invalid: list[int] = []
    for i, pattern in enumerate(request.patterns):
        try:
            regex.compile(pattern)
        except regex.error, OverflowError, RecursionError:
            invalid.append(i)
    return invalid


@app.post("/run-figures")
def run_figures(request: RunFiguresRequest) -> RunFiguresResult:
    return comparison.run_figures(request)
