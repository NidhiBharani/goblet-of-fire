"""What a refused model call means, whatever the harness that passes it on."""

import json
from typing import Any

from pydantic import ValidationError

from contracts import GatewayError
from runner.adapter import BudgetReached, Failed

MODEL_CALL = "a model call"
"""Where a fault was, when the harness worked and its model call did not."""


def find_gateway_error(text: str) -> GatewayError | None:
    """The gateway's error inside what a harness says about it, or None when it holds none."""
    start = text.find("{")
    if start < 0:
        return None
    try:
        found, _ = json.JSONDecoder().raw_decode(text, start)
        # A provider's own error, passed on by the gateway, may have more in it.
        fields: dict[str, Any] = {name: found.get(name) for name in GatewayError.model_fields}
        return GatewayError.model_validate(fields)
    except json.JSONDecodeError, ValidationError:
        return None


def ending_after(error: GatewayError) -> BudgetReached | Failed:
    match error.code:
        case "step_budget_reached":
            return BudgetReached("steps")
        case "token_budget_reached":
            return BudgetReached("tokens")
        case "provider_fault":
            says = f"The provider did not answer: {error.message}"
        case "model_refused":
            says = f"The model refused the request: {error.message}"
        case "context_length_exceeded":
            says = f"The conversation passed the model's context limit: {error.message}"
    return Failed("provider", MODEL_CALL, says)
