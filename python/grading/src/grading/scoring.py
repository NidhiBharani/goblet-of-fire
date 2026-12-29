"""Use the decimal values the author supplied through the pass mark comparison."""

from collections.abc import Iterable
from fractions import Fraction

from contracts import AllMustPass, JudgeMark, RubricResult, ScorePart, Weighted


def weighted_score(percentages: Iterable[tuple[float, int | Fraction]]) -> Fraction:
    total = Fraction()
    earned = Fraction()
    for weight, percentage in percentages:
        amount = Fraction(str(weight))
        total += amount
        earned += amount * percentage
    return earned / total


def rubric_score(marks: Iterable[JudgeMark]) -> Fraction:
    return weighted_score((m.weight, 100 if m.met else 0) for m in marks)


def earned_weight(weight: float, percentage: Fraction) -> float:
    return float(Fraction(str(weight)) * percentage / 100)


def assessment_score(
    checks: list[ScorePart], rubric: RubricResult | None, rule: AllMustPass | Weighted
) -> tuple[Fraction, ScorePart | None]:
    """Use the marks and weights even after a JSON round trip rounds the rubric percentage."""
    scores: list[tuple[float, int | Fraction]] = [
        (p.weight, 100 if p.earned else 0) for p in checks
    ]
    if not rubric:
        return weighted_score(scores), None
    weight = rule.rubricWeight if isinstance(rule, Weighted) else 1
    percentage = rubric_score(rubric.marks) if rubric.marks else Fraction(str(rubric.score))
    scores.append((weight, percentage))
    return weighted_score(scores), ScorePart(
        name="Rubric", weight=weight, required=False, earned=earned_weight(weight, percentage)
    )
