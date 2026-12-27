from typing import Literal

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
)
from grading import checks, comparison, planner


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
    seen: set[str] = set()
    for index, task in enumerate(request.tasks):
        if task.task in seen:
            # JSON Schema cannot say this. Its trials would count as one more task.
            loc = ("body", "tasks", index, "task")
            fault = {"loc": loc, "msg": "This task is already in the list", "type": "task_repeated"}
            raise RequestValidationError([fault])
        seen.add(task.task)
    return comparison.compare(request)


@app.post("/sample-size")
def sample_size(request: SampleSizeRequest) -> SampleSizeResult:
    return planner.plan(request)
