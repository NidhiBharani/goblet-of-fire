from collections.abc import Mapping, Sequence
from typing import Any

import pytest
from fastapi.testclient import TestClient
from service import post

from grading.app import app

INVOICE = {"path": "invoice.json", "content": '{"total": 1240.00}'}


def grade(
    *checks: Mapping[str, object],
    final_answer: str | None = None,
    files: Sequence[Mapping[str, str | None]] = (),
) -> dict[str, Any]:
    result = post("/grade", {"checks": checks, "final_answer": final_answer, "files": files})
    return {k: result[k] for k in ("passed", "checks")}


def test_file_exists_passes_when_the_file_is_there() -> None:
    check = {"type": "file_exists", "name": "Invoice written", "path": "invoice.json"}

    assert grade(check, files=[INVOICE]) == {
        "passed": True,
        "checks": [
            {
                "name": "Invoice written",
                "looked_at": "invoice.json",
                "expected": "The file exists",
                "found": "The file exists",
                "outcome": "passed",
                "message": "The file is there.",
            }
        ],
    }


def test_file_exists_fails_when_the_file_is_missing() -> None:
    check = {"type": "file_exists", "name": "Invoice written", "path": "invoice.json"}

    result = grade(check, files=[{"path": "notes/invoice.json", "content": "{}"}])

    assert result == {
        "passed": False,
        "checks": [
            {
                "name": "Invoice written",
                "looked_at": "invoice.json",
                "expected": "The file exists",
                "found": None,
                "outcome": "failed",
                "message": "The file is not there.",
            }
        ],
    }


TOTAL_EQUALS = {
    "type": "file_content_equals",
    "name": "Total",
    "path": "total.txt",
    "expected": "1116.00",
}


def test_file_content_equals_fails_when_the_file_is_missing() -> None:
    result = grade(TOTAL_EQUALS)

    assert result["passed"] is False
    assert result["checks"][0]["outcome"] == "failed"
    assert result["checks"][0]["found"] is None
    assert result["checks"][0]["message"] == "The file is not there."


def test_file_content_equals_fails_when_the_file_is_not_text() -> None:
    result = grade(TOTAL_EQUALS, files=[{"path": "total.txt", "content": None}])

    assert result["passed"] is False
    assert result["checks"][0]["outcome"] == "failed"
    assert result["checks"][0]["found"] is None
    assert result["checks"][0]["message"] == "The file is there but is not text."


TOTAL_CONTAINED = {
    "type": "file_content_contains",
    "name": "Total",
    "path": "invoice.json",
    "expected": "1116.00",
}
ANSWER_EQUALS = {"type": "final_answer_equals", "name": "Answer", "expected": "$1,116.00"}
ANSWER_CONTAINS = {"type": "final_answer_contains", "name": "Order named", "expected": "2208"}
ANSWER_MATCHES = {
    "type": "final_answer_matches",
    "name": "Due date",
    "pattern": "17 January( 2027)?[.]$",
}


@pytest.mark.parametrize(
    ("check", "text", "passed", "message"),
    [
        (TOTAL_EQUALS, "1116.00", True, "The file is exactly the expected text."),
        (TOTAL_EQUALS, "1116.00\n", False, "The file is not exactly the expected text."),
        (TOTAL_CONTAINED, '{"total": 1116.00}', True, "The file contains the expected text."),
        (
            TOTAL_CONTAINED,
            '{"total": 1240.00}',
            False,
            "The file does not contain the expected text.",
        ),
        (ANSWER_EQUALS, "$1,116.00", True, "The final answer is exactly the expected text."),
        (
            ANSWER_EQUALS,
            "The total is $1,116.00",
            False,
            "The final answer is not exactly the expected text.",
        ),
        (
            ANSWER_CONTAINS,
            "Order 2208 is invoiced.",
            True,
            "The final answer contains the expected text.",
        ),
        (
            ANSWER_CONTAINS,
            "Order 2280 is invoiced.",
            False,
            "The final answer does not contain the expected text.",
        ),
        (
            ANSWER_MATCHES,
            "It is due on 17 January.",
            True,
            "The final answer matches the pattern.",
        ),
        (
            ANSWER_MATCHES,
            "It is due on 17 January 2026.",
            False,
            "The final answer does not match the pattern.",
        ),
    ],
)
def test_a_check_on_a_text_shows_what_it_compared(
    check: dict[str, str], text: str, passed: bool, message: str
) -> None:
    path = check.get("path")
    result = (
        grade(check, files=[{"path": path, "content": text}])
        if path
        else grade(check, final_answer=text)
    )

    assert result == {
        "passed": passed,
        "checks": [
            {
                "name": check["name"],
                "looked_at": path or "The final answer",
                "expected": check.get("expected") or check["pattern"],
                "found": text,
                "outcome": "passed" if passed else "failed",
                "message": message,
            }
        ],
    }


@pytest.mark.parametrize(
    "check",
    [ANSWER_EQUALS, {**ANSWER_EQUALS, "expected": ""}, ANSWER_CONTAINS, ANSWER_MATCHES],
)
def test_a_final_answer_check_fails_when_the_trial_left_none(check: dict[str, str]) -> None:
    result = grade(check, final_answer=None)

    assert result["passed"] is False
    assert result["checks"][0]["outcome"] == "failed"
    assert result["checks"][0]["found"] is None
    assert result["checks"][0]["message"] == "The trial left no final answer."


BAD_PATTERN = {**ANSWER_MATCHES, "pattern": "17 (January"}


def test_a_check_with_a_bad_pattern_could_not_run() -> None:
    assert grade(BAD_PATTERN, final_answer="17 January") == {
        "passed": False,
        "checks": [
            {
                "name": "Due date",
                "looked_at": "The final answer",
                "expected": "17 (January",
                "found": "17 January",
                "outcome": "could_not_run",
                "message": "The pattern is not valid: missing ) at position 11.",
            }
        ],
    }


def test_a_bad_pattern_is_an_error_even_when_the_trial_left_no_final_answer() -> None:
    result = grade(BAD_PATTERN, final_answer=None)

    assert result["passed"] is False
    assert result["checks"][0]["outcome"] == "could_not_run"
    assert result["checks"][0]["found"] is None


def test_a_pattern_that_takes_too_long_could_not_run() -> None:
    result = grade({**ANSWER_MATCHES, "pattern": "^(a|aa)+$"}, final_answer="a" * 60 + "!")

    assert result["passed"] is False
    assert result["checks"][0]["outcome"] == "could_not_run"
    assert result["checks"][0]["message"] == "The pattern took too long to match."


def outcomes(result: dict[str, Any]) -> dict[str, str]:
    return {check["name"]: check["outcome"] for check in result["checks"]}


def test_the_task_passes_when_every_check_passes() -> None:
    result = grade(
        TOTAL_CONTAINED,
        ANSWER_CONTAINS,
        final_answer="Order 2208 is invoiced.",
        files=[{"path": "invoice.json", "content": '{"total": 1116.00}'}],
    )

    assert result["passed"] is True
    assert outcomes(result) == {"Total": "passed", "Order named": "passed"}


def test_the_task_fails_when_one_check_fails() -> None:
    result = grade(TOTAL_CONTAINED, ANSWER_CONTAINS, final_answer="2208", files=[INVOICE])

    assert result["passed"] is False
    assert outcomes(result) == {"Total": "failed", "Order named": "passed"}


def test_a_check_that_could_not_run_does_not_stop_the_others() -> None:
    result = grade(BAD_PATTERN, ANSWER_CONTAINS, final_answer="Order 2208")

    assert result["passed"] is False
    assert outcomes(result) == {"Due date": "could_not_run", "Order named": "passed"}


def test_a_trial_that_left_nothing_is_graded_on_what_is_there() -> None:
    result = grade(TOTAL_EQUALS, ANSWER_CONTAINS, final_answer=None, files=[])

    assert result["passed"] is False
    assert outcomes(result) == {"Total": "failed", "Order named": "failed"}


def test_a_trial_with_no_final_answer_still_passes_a_check_on_its_files() -> None:
    result = grade(
        TOTAL_CONTAINED,
        final_answer=None,
        files=[{"path": "invoice.json", "content": '{"total": 1116.00}'}],
    )

    assert result["passed"] is True


def refuse(**change: object) -> list[dict[str, Any]]:
    """The faults of a request that is right except for the change."""
    request = {"checks": [ANSWER_EQUALS], "final_answer": "$1,116.00", "files": [], **change}
    response = TestClient(app).post("/grade", json=request)
    assert response.status_code == 422, response.text
    return response.json()["detail"]


def test_a_check_type_that_does_not_exist_is_refused() -> None:
    faults = refuse(checks=[ANSWER_EQUALS, {**ANSWER_EQUALS, "type": "unknown"}])

    assert [fault["loc"] for fault in faults] == [["body", "checks", 1, "type"]]


def test_a_check_with_no_type_is_refused() -> None:
    faults = refuse(checks=[{"name": "Answer", "expected": "$1,116.00"}])

    assert [fault["loc"] for fault in faults] == [["body", "checks", 0, "type"]]


def test_a_task_with_no_checks_is_refused() -> None:
    faults = refuse(checks=[])

    assert [fault["loc"] for fault in faults] == [["body", "checks"]]


def test_a_refusal_names_every_field_at_fault_and_leaves_out_what_it_held() -> None:
    faults = refuse(
        checks=[{"type": "file_exists", "name": "Passwords", "path": "../passwd"}],
        final_answer=1116,
        config="House config v4",
    )

    assert [fault["loc"] for fault in faults] == [
        ["body", "checks", 0, "file_exists", "path"],
        ["body", "final_answer"],
        ["body", "config"],
    ]
    assert "House config v4" not in str(faults)
    assert "../passwd" not in str(faults)


def test_a_request_that_leaves_out_the_final_answer_is_refused() -> None:
    response = TestClient(app).post("/grade", json={"checks": [ANSWER_EQUALS], "files": []})

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "final_answer"]


def test_a_request_that_is_not_json_is_refused() -> None:
    response = TestClient(app).post(
        "/grade", content="{", headers={"content-type": "application/json"}
    )

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"][0] == "body"


def test_only_changed_compares_omitted_files_by_bytes_across_steps() -> None:
    binary = {
        "path": "binary.dat",
        "content": None,
        "size": 1,
        "omitted": "not_text",
        "sha256": "a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89",
    }
    large = {
        "path": "large",
        "content": None,
        "size": 6_000_000,
        "omitted": "too_large",
        "sha256": "149c891307857cb4a99aa261b6b74954a42aba366a12d1cc2b600d737f689c83",
    }
    request = {
        "checks": [{"type": "only_changed", "name": "scope", "paths": ["answer"]}],
        "starting_files": [binary, large],
        "files": [binary, large, {"path": "answer", "content": "new"}],
        "final_answer": None,
    }
    assert post("/grade", request)["passed"]

    replaced = {
        **binary,
        "sha256": "aa687b58b0e73e2e383f8c500d75b591e188efe0168b3ffbcd3771caaa6dd4c7",
    }
    result = post("/grade", {**request, "files": [replaced]})
    assert result["checks"][0]["found"] == '["binary.dat", "large"]'


JSON_EQUALS = {"type": "file_json_equals", "name": "Total", "path": "a.json", "pointer": ""}


@pytest.mark.parametrize(
    ("expected", "content"),
    [
        (2, "2.0"),
        (2.0, "2"),
        (1240, "1240.00"),
        (100, "1e2"),
        ({"total": 1240, "lines": [1, 2.5]}, '{"lines": [1.0, 2.50], "total": 1240.00}'),
        ([{"paid": True, "note": None}], '[{"note": null, "paid": true}]'),
        ("2", '"2"'),
    ],
)
def test_equal_json_values_pass_however_they_are_written(expected: object, content: str) -> None:
    result = grade(
        {**JSON_EQUALS, "expected": expected}, files=[{"path": "a.json", "content": content}]
    )

    assert result["passed"] is True
    assert result["checks"][0]["message"] == "Matches."


@pytest.mark.parametrize(
    ("expected", "content"),
    [
        (2, "2.1"),
        (2, '"2"'),
        (True, "1"),
        (1, "true"),
        (False, "0"),
        (0, "false"),
        (None, "0"),
        ({"paid": [True]}, '{"paid": [1]}'),
        ({"paid": [0]}, '{"paid": [false]}'),
        ([1, 2], "[2, 1]"),
        ([1], "[1, 2]"),
        ({"total": 1}, '{"total": 1, "tax": 0}'),
        ({"total": 1, "tax": None}, '{"total": 1}'),
        ([], "{}"),
        (9007199254740993, "9007199254740992.0"),
        (None, "not JSON"),
        (None, "NaN"),
    ],
)
def test_different_json_values_fail(expected: object, content: str) -> None:
    result = grade(
        {**JSON_EQUALS, "expected": expected}, files=[{"path": "a.json", "content": content}]
    )

    assert result["passed"] is False
    assert result["checks"][0]["message"] == "Does not match."


def test_a_json_check_shows_both_values() -> None:
    check = {**JSON_EQUALS, "pointer": "/total", "expected": 1240}

    assert grade(check, files=[{"path": "a.json", "content": '{"total": 1240.00}'}]) == {
        "passed": True,
        "checks": [
            {
                "name": "Total",
                "looked_at": "a.json#/total",
                "expected": "1240",
                "found": "1240.0",
                "outcome": "passed",
                "message": "Matches.",
            }
        ],
    }


def test_decimal_weights_at_a_pass_mark_and_slash_text_in_a_reply() -> None:
    request = {
        "checks": [
            dict(type="final_answer_equals", name="Code", expected="1/3", weight=0.17),
            dict(type="final_answer_equals", name="Other", expected="0.33", weight=0.17),
        ],
        "files": [],
        "final_answer": "1/3",
        "scoring": {"rule": "weighted", "passMark": 50, "rubricWeight": 0},
    }
    result = post("/grade", request)
    assert result["score"] == 50 and result["passed"]
    assert result["checks"][0]["found"] == "1/3"
    scoring = {"rule": "weighted", "passMark": 50.00000001, "rubricWeight": 0}
    assert not post("/grade", {**request, "scoring": scoring})["passed"]


def test_weighted_workspace_and_required_check() -> None:
    checks: list[dict[str, object]] = [
        {
            "type": "file_json_equals",
            "name": "total",
            "path": "a",
            "pointer": "/a~1b/0/~0",
            "expected": 2,
            "weight": 3,
        },
        {"type": "only_changed", "name": "scope", "paths": ["a"]},
        {"type": "file_absent", "name": "gone", "path": "old"},
    ]
    request = {
        "checks": checks,
        "starting_files": [{"path": "old", "content": "x"}],
        "files": [{"path": "a", "content": '{"a/b":[{"~":2}]}'}],
        "final_answer": None,
        "scoring": {"rule": "weighted", "passMark": 80, "rubricWeight": 0},
    }
    result = post("/grade", request)
    assert result["checks"][1]["found"] == '["old"]'
    assert result["score"] == result["pass_mark"] == 80
    assert result["passed"]
    assert [p["earned"] for p in result["parts"]] == [3, 0, 1]
    assert not post("/grade", {**request, "scoring": {"rule": "all_must_pass"}})["passed"]
    checks[1]["required"] = True
    assert not post("/grade", request)["passed"]


@pytest.mark.parametrize(
    ("code", "outcome"), [(0, "passed"), (1, "failed"), (None, "could_not_run")]
)
def test_unit_run(code: int | None, outcome: str) -> None:
    request = {
        "checks": [
            {
                "type": "unit_tests",
                "name": "suite",
                "test_files": [{"path": "test.py", "content": "assert True"}],
                "command": "python test.py",
            }
        ],
        "files": [],
        "final_answer": None,
        "test_runs": [
            {
                "name": "suite",
                "exit_code": code,
                "output": "detail",
                "passed": int(code == 0),
                "failed": int(code == 1),
            }
        ],
    }
    grade_result = post("/grade", request)
    assert grade_result["checks"][0]["outcome"] == outcome
    assert grade_result["test_runs"] == request["test_runs"]


RIGHT = {"checks": [ANSWER_EQUALS], "files": [], "final_answer": "$1,116.00"}
WRONG = {**RIGHT, "final_answer": "wrong"}


def test_one_trial_combines_two_steps_and_a_task_rubric() -> None:
    first = post("/grade", RIGHT)
    second = post("/grade", WRONG)
    task = post(
        "/grade",
        {
            "checks": [],
            "files": [],
            "final_answer": "wrong",
            "rubric_result": {
                "marks": [],
                "score": 50,
                "pass_mark": 50,
                "passed": True,
                "required_met": True,
            },
        },
    )
    # 2 full points, none for the second step, half a point for the task.
    body = {
        "assessments": [
            {"step": 1, "weight": 2, "grade": first},
            {"step": 2, "grade": second},
            {"step": None, "grade": task},
        ],
        "pass_mark": 62.5,
    }
    result = post("/aggregate", body)
    assert result["passed"]
    assert result["score"] == result["pass_mark"] == 62.5
    assert [part["earned"] for part in result["parts"]] == [2, 0, 0.5]
    assert [row["grade"]["score"] for row in result["assessments"]] == [100, 0, 50]
    assert result["assessments"][2]["grade"]["rubric_result"]["passed"]


@pytest.mark.parametrize(
    ("change", "stop"),
    [({"required": True}, None), ({"stop_on_failure": True}, 2), ({"status": "budget_reached"}, 2)],
)
def test_a_high_score_cannot_override_a_required_failure_stop_or_budget(
    change: dict[str, object], stop: int | None
) -> None:
    right = post("/grade", RIGHT)
    wrong = post("/grade", WRONG)
    last = {"step": 3, "grade": None, "status": "skipped"} if stop else {"step": 3, "grade": right}
    result = post(
        "/aggregate",
        {
            "assessments": [
                {"step": 1, "weight": 8, "grade": right},
                {"step": 2, "grade": wrong, **change},
                last,
            ],
            "pass_mark": 80,
        },
    )
    assert result["score"] == (80 if stop else 90)
    assert not result["passed"]
    assert result["stopped_at"] == stop


def test_aggregate_refuses_a_missing_assessment_without_a_stop() -> None:
    first = post("/grade", RIGHT)
    response = TestClient(app).post(
        "/aggregate",
        json={
            "assessments": [
                {"step": 1, "grade": first},
                {"step": 2, "grade": None, "status": "skipped"},
            ],
            "pass_mark": 50,
        },
    )
    assert response.status_code == 422


def test_a_single_step_preserves_its_own_pass_rule() -> None:
    grade = post(
        "/grade",
        {
            **RIGHT,
            "checks": [{**ANSWER_EQUALS, "weight": 4}, ANSWER_CONTAINS],
            "scoring": {"rule": "weighted", "passMark": 80, "rubricWeight": 0},
        },
    )
    result = post("/aggregate", {"assessments": [{"step": 1, "grade": grade}], "pass_mark": 100})
    assert result["score"] == result["pass_mark"] == 80
    assert result["passed"]


@pytest.mark.parametrize("required", ["criterion", "check"])
def test_other_steps_cannot_compensate_for_a_required_check_or_criterion(required: str) -> None:
    right = post("/grade", RIGHT)
    wrong = post(
        "/grade",
        {
            **WRONG,
            "checks": [{**ANSWER_EQUALS, "required": required == "check"}],
            "rubric_result": {
                "marks": [],
                "score": 0,
                "pass_mark": 80,
                "passed": False,
                "required_met": required != "criterion",
            },
        },
    )
    result = post(
        "/aggregate",
        {
            "assessments": [{"step": 1, "grade": right}, {"step": 2, "grade": wrong}],
            "pass_mark": 50,
        },
    )
    assert result["score"] == 50
    assert not result["passed"]


def test_full_marks_with_decimal_step_weights_meet_a_hundred_percent_cutoff() -> None:
    full = post("/grade", RIGHT)
    result = post(
        "/aggregate",
        {
            "assessments": [
                {"step": 1, "weight": 0.1, "grade": full},
                {"step": 2, "weight": 1.3, "grade": full},
            ],
            "pass_mark": 100,
        },
    )
    assert result["score"] == 100
    assert result["passed"]


def test_complementary_step_scores_meet_the_exact_overall_pass_mark() -> None:
    checks = [
        dict(type="final_answer_contains", name="Tax", expected="tax", weight=1),
        dict(type="final_answer_contains", name="Total", expected="total", weight=5),
    ]
    # The two steps earn 1/6 and 5/6. Their mean is exactly 50%.
    rows: list[dict[str, object]] = []
    for step, reply in enumerate(("tax", "total"), 1):
        grade = post("/grade", {"checks": checks, "files": [], "final_answer": reply})
        rows.append({"step": step, "grade": grade})
    for mark, passed in [(50, True), (50.00000000000001, False)]:
        result = post("/aggregate", {"assessments": rows, "pass_mark": mark})
        assert result["score"] == 50
        assert result["passed"] is passed
