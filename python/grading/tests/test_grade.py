from collections.abc import Mapping, Sequence
from typing import Any

import pytest
from fastapi.testclient import TestClient

from grading.app import app

INVOICE = {"path": "invoice.json", "content": '{"total": 1240.00}'}


def grade(
    *checks: dict[str, str],
    final_answer: str | None = None,
    files: Sequence[Mapping[str, str | None]] = (),
) -> dict[str, Any]:
    request = {"checks": checks, "final_answer": final_answer, "files": files}
    response = TestClient(app).post("/grade", json=request)
    assert response.status_code == 200, response.text
    return {k: response.json()[k] for k in ("passed", "checks")}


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


def test_file_content_equals_passes_on_exactly_the_expected_text() -> None:
    assert grade(TOTAL_EQUALS, files=[{"path": "total.txt", "content": "1116.00"}]) == {
        "passed": True,
        "checks": [
            {
                "name": "Total",
                "looked_at": "total.txt",
                "expected": "1116.00",
                "found": "1116.00",
                "outcome": "passed",
                "message": "The file is exactly the expected text.",
            }
        ],
    }


def test_file_content_equals_fails_on_any_other_text() -> None:
    assert grade(TOTAL_EQUALS, files=[{"path": "total.txt", "content": "1116.00\n"}]) == {
        "passed": False,
        "checks": [
            {
                "name": "Total",
                "looked_at": "total.txt",
                "expected": "1116.00",
                "found": "1116.00\n",
                "outcome": "failed",
                "message": "The file is not exactly the expected text.",
            }
        ],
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


def test_file_content_contains_passes_when_the_expected_text_is_in_the_file() -> None:
    files = [{"path": "invoice.json", "content": '{"total": 1116.00}'}]

    assert grade(TOTAL_CONTAINED, files=files) == {
        "passed": True,
        "checks": [
            {
                "name": "Total",
                "looked_at": "invoice.json",
                "expected": "1116.00",
                "found": '{"total": 1116.00}',
                "outcome": "passed",
                "message": "The file contains the expected text.",
            }
        ],
    }


def test_file_content_contains_fails_when_the_expected_text_is_not_in_the_file() -> None:
    assert grade(TOTAL_CONTAINED, files=[INVOICE]) == {
        "passed": False,
        "checks": [
            {
                "name": "Total",
                "looked_at": "invoice.json",
                "expected": "1116.00",
                "found": '{"total": 1240.00}',
                "outcome": "failed",
                "message": "The file does not contain the expected text.",
            }
        ],
    }


ANSWER_EQUALS = {"type": "final_answer_equals", "name": "Answer", "expected": "$1,116.00"}


def test_final_answer_equals_passes_on_exactly_the_expected_text() -> None:
    assert grade(ANSWER_EQUALS, final_answer="$1,116.00") == {
        "passed": True,
        "checks": [
            {
                "name": "Answer",
                "looked_at": "The final answer",
                "expected": "$1,116.00",
                "found": "$1,116.00",
                "outcome": "passed",
                "message": "The final answer is exactly the expected text.",
            }
        ],
    }


def test_final_answer_equals_fails_on_any_other_text() -> None:
    assert grade(ANSWER_EQUALS, final_answer="The total is $1,116.00") == {
        "passed": False,
        "checks": [
            {
                "name": "Answer",
                "looked_at": "The final answer",
                "expected": "$1,116.00",
                "found": "The total is $1,116.00",
                "outcome": "failed",
                "message": "The final answer is not exactly the expected text.",
            }
        ],
    }


ANSWER_CONTAINS = {"type": "final_answer_contains", "name": "Order named", "expected": "2208"}


def test_final_answer_contains_passes_when_the_expected_text_is_in_it() -> None:
    assert grade(ANSWER_CONTAINS, final_answer="Order 2208 is invoiced.") == {
        "passed": True,
        "checks": [
            {
                "name": "Order named",
                "looked_at": "The final answer",
                "expected": "2208",
                "found": "Order 2208 is invoiced.",
                "outcome": "passed",
                "message": "The final answer contains the expected text.",
            }
        ],
    }


def test_final_answer_contains_fails_when_the_expected_text_is_not_in_it() -> None:
    assert grade(ANSWER_CONTAINS, final_answer="Order 2280 is invoiced.") == {
        "passed": False,
        "checks": [
            {
                "name": "Order named",
                "looked_at": "The final answer",
                "expected": "2208",
                "found": "Order 2280 is invoiced.",
                "outcome": "failed",
                "message": "The final answer does not contain the expected text.",
            }
        ],
    }


ANSWER_MATCHES = {
    "type": "final_answer_matches",
    "name": "Due date",
    "pattern": "17 January( 2027)?[.]$",
}


def test_final_answer_matches_passes_when_the_pattern_is_found_in_it() -> None:
    assert grade(ANSWER_MATCHES, final_answer="It is due on 17 January.") == {
        "passed": True,
        "checks": [
            {
                "name": "Due date",
                "looked_at": "The final answer",
                "expected": "17 January( 2027)?[.]$",
                "found": "It is due on 17 January.",
                "outcome": "passed",
                "message": "The final answer matches the pattern.",
            }
        ],
    }


def test_final_answer_matches_fails_when_the_pattern_is_not_found_in_it() -> None:
    assert grade(ANSWER_MATCHES, final_answer="It is due on 17 January 2026.") == {
        "passed": False,
        "checks": [
            {
                "name": "Due date",
                "looked_at": "The final answer",
                "expected": "17 January( 2027)?[.]$",
                "found": "It is due on 17 January 2026.",
                "outcome": "failed",
                "message": "The final answer does not match the pattern.",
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
    client = TestClient(app)
    response = client.post("/grade", json=request)
    assert response.status_code == 200, response.text
    assert response.json()["passed"]

    replaced = {
        **binary,
        "sha256": "aa687b58b0e73e2e383f8c500d75b591e188efe0168b3ffbcd3771caaa6dd4c7",
    }
    result = client.post("/grade", json={**request, "files": [replaced]}).json()
    assert result["checks"][0]["found"] == '["binary.dat", "large"]'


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
    client = TestClient(app)
    result = client.post("/grade", json=request).json()
    assert result["score"] == 50 and result["passed"]
    assert result["checks"][0]["found"] == "1/3"
    assert not client.post(
        "/grade",
        json={
            **request,
            "scoring": {"rule": "weighted", "passMark": 50.00000001, "rubricWeight": 0},
        },
    ).json()["passed"]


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
    client = TestClient(app)
    result = client.post("/grade", json=request).json()
    assert result["checks"][1]["found"] == '["old"]'
    assert result["score"] == result["pass_mark"] == 80
    assert result["passed"]
    assert [p["earned"] for p in result["parts"]] == [3, 0, 1]
    assert not client.post("/grade", json={**request, "scoring": {"rule": "all_must_pass"}}).json()[
        "passed"
    ]
    checks[1]["required"] = True
    assert not client.post("/grade", json=request).json()["passed"]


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
    grade_result = TestClient(app).post("/grade", json=request).json()
    assert grade_result["checks"][0]["outcome"] == outcome
    assert grade_result["test_runs"] == request["test_runs"]


def test_one_trial_combines_two_steps_and_a_task_rubric() -> None:
    client = TestClient(app)
    first = client.post(
        "/grade", json={"checks": [ANSWER_EQUALS], "files": [], "final_answer": "$1,116.00"}
    ).json()
    second = client.post(
        "/grade", json={"checks": [ANSWER_EQUALS], "files": [], "final_answer": "wrong"}
    ).json()
    task = client.post(
        "/grade",
        json={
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
    ).json()
    # 2 full points, none for the second step, half a point for the task.
    body = {
        "assessments": [
            {"step": 1, "weight": 2, "grade": first},
            {"step": 2, "grade": second},
            {"step": None, "grade": task},
        ],
        "pass_mark": 62.5,
    }
    response = client.post("/aggregate", json=body)
    assert response.status_code == 200, response.text
    result = response.json()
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
    client = TestClient(app)
    right = client.post(
        "/grade", json={"checks": [ANSWER_EQUALS], "files": [], "final_answer": "$1,116.00"}
    ).json()
    wrong = client.post(
        "/grade", json={"checks": [ANSWER_EQUALS], "files": [], "final_answer": "wrong"}
    ).json()
    last = {"step": 3, "grade": None, "status": "skipped"} if stop else {"step": 3, "grade": right}
    response = client.post(
        "/aggregate",
        json={
            "assessments": [
                {"step": 1, "weight": 8, "grade": right},
                {"step": 2, "grade": wrong, **change},
                last,
            ],
            "pass_mark": 80,
        },
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["score"] == (80 if stop else 90)
    assert not result["passed"]
    assert result["stopped_at"] == stop


def test_aggregate_refuses_a_missing_assessment_without_a_stop() -> None:
    client = TestClient(app)
    first = client.post(
        "/grade", json={"checks": [ANSWER_EQUALS], "files": [], "final_answer": "$1,116.00"}
    ).json()
    response = client.post(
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
    client = TestClient(app)
    grade = client.post(
        "/grade",
        json={
            "checks": [{**ANSWER_EQUALS, "weight": 4}, ANSWER_CONTAINS],
            "files": [],
            "final_answer": "$1,116.00",
            "scoring": {"rule": "weighted", "passMark": 80, "rubricWeight": 0},
        },
    ).json()
    result = client.post(
        "/aggregate", json={"assessments": [{"step": 1, "grade": grade}], "pass_mark": 100}
    ).json()
    assert result["score"] == result["pass_mark"] == 80
    assert result["passed"]


@pytest.mark.parametrize("required", ["criterion", "check"])
def test_other_steps_cannot_compensate_for_a_required_check_or_criterion(required: str) -> None:
    client = TestClient(app)
    right = client.post(
        "/grade", json={"checks": [ANSWER_EQUALS], "files": [], "final_answer": "$1,116.00"}
    ).json()
    wrong = client.post(
        "/grade",
        json={
            "checks": [{**ANSWER_EQUALS, "required": required == "check"}],
            "files": [],
            "final_answer": "wrong",
            "rubric_result": {
                "marks": [],
                "score": 0,
                "pass_mark": 80,
                "passed": False,
                "required_met": required != "criterion",
            },
        },
    ).json()
    result = client.post(
        "/aggregate",
        json={
            "assessments": [{"step": 1, "grade": right}, {"step": 2, "grade": wrong}],
            "pass_mark": 50,
        },
    ).json()
    assert result["score"] == 50
    assert not result["passed"]


def test_full_marks_with_decimal_step_weights_meet_a_hundred_percent_cutoff() -> None:
    client = TestClient(app)
    full = client.post(
        "/grade", json={"checks": [ANSWER_EQUALS], "files": [], "final_answer": "$1,116.00"}
    ).json()
    response = client.post(
        "/aggregate",
        json={
            "assessments": [
                {"step": 1, "weight": 0.1, "grade": full},
                {"step": 2, "weight": 1.3, "grade": full},
            ],
            "pass_mark": 100,
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["score"] == 100
    assert response.json()["passed"]


def test_complementary_step_scores_meet_the_exact_overall_pass_mark() -> None:
    client = TestClient(app)
    checks = [
        dict(type="final_answer_contains", name="Tax", expected="tax", weight=1),
        dict(type="final_answer_contains", name="Total", expected="total", weight=5),
    ]
    # The two steps earn 1/6 and 5/6. Their mean is exactly 50%.
    rows: list[dict[str, object]] = []
    for step, reply in enumerate(("tax", "total"), 1):
        response = client.post(
            "/grade", json={"checks": checks, "files": [], "final_answer": reply}
        )
        assert response.status_code == 200, response.text
        rows.append({"step": step, "grade": response.json()})
    for mark, passed in [(50, True), (50.00000000000001, False)]:
        result = client.post("/aggregate", json={"assessments": rows, "pass_mark": mark})
        assert result.status_code == 200, result.text
        assert result.json()["score"] == 50
        assert result.json()["passed"] is passed
