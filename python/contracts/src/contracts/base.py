from pydantic import BaseModel, ConfigDict


class Contract(BaseModel):
    """What JSON Schema means and Pydantic does not by default, for every generated model."""

    model_config = ConfigDict(
        # A number sent as text is refused, as it is in TypeScript.
        strict=True,
        extra="forbid",
        # A refused trial spec must not print its token.
        hide_input_in_errors=True,
    )
