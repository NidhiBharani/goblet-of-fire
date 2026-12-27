from typing import Literal

import regex
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from contracts import (
    ComparisonRequest,
    ComparisonResult,
    GradeRequest,
    GradeResult,
    SampleSizeRequest,
    SampleSizeResult,
    StatisticalCalibrationRequest,
    StatisticalCalibrationResult,
)
from grading import checks, comparison, comparison_faults, planner, statistical_calibration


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
    return checks.grade(request)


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
    return statistical_calibration.calibrate(request)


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
