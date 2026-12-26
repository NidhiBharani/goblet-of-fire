from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel

from contracts import GradeRequest, GradeResult
from grading import checks


class Health(BaseModel):
    status: Literal["ok"] = "ok"


app = FastAPI(title="Grading service")


@app.get("/health")
def health() -> Health:
    return Health()


@app.post("/grade")
def grade(request: GradeRequest) -> GradeResult:
    return checks.grade(request)
