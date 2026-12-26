# Generated from contracts.schema.json by `pnpm contracts:generate`. Do not edit.

from typing import Annotated
from pydantic import ConfigDict, Field
from contracts.base import Contract


class StartingFile(Contract):
    model_config = ConfigDict(
        extra="forbid",
    )
    path: Annotated[str, Field(pattern="^([^/]*[^/.][^/]*|[.]{3,})(/([^/]*[^/.][^/]*|[.]{3,}))*$")]
    """
    A file inside the workspace: relative, with / between folders, and never . or .. as a folder.
    """
    content: str
    """
    The file's text, written as UTF-8.
    """


class Settings(Contract):
    """
    What the model gateway applies to every model call of a trial. Null leaves the model's own default.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    model: Annotated[str, Field(min_length=1)]
    """
    The model name asked for on the proxy link.
    """
    temperature: Annotated[float | None, Field(ge=0.0)]
    thinking_effort: Annotated[str | None, Field(min_length=1)]
    """
    One of the model's own levels, such as low or high.
    """
    max_output_tokens: Annotated[int | None, Field(ge=1)]


class TrialSpec(Contract):
    """
    Everything a trial container is given. It never says which config it runs, and holds no checks, expected values or answer.
    """

    model_config = ConfigDict(
        extra="forbid",
    )
    question: Annotated[str, Field(min_length=1)]
    """
    The prompt the agent is given.
    """
    starting_files: list[StartingFile]
    """
    The task version's files, written into the workspace before the session starts.
    """
    settings: Settings
    step_budget: Annotated[int, Field(ge=1)]
    """
    The most model calls the trial may make.
    """
    token_budget: Annotated[int, Field(ge=1)]
    """
    The most tokens the trial may use, over all its model calls.
    """
    time_limit_seconds: Annotated[int, Field(ge=1)]
    gateway_address: Annotated[str, Field(pattern="^https?://[^/]")]
    """
    The base address of the model gateway's OpenAI-compatible chat API.
    """
    trial_token: Annotated[str, Field(min_length=1)]
    """
    The key for the model gateway. It works for this trial only.
    """
