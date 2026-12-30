"""What a harness supports, as the capabilities.json of its folder declares it (HAR-04)."""

from pathlib import Path
from typing import Literal

from pydantic import BaseModel

type SettingName = Literal[
    "memory_mode",
    "skills",
    "tools",
    "step_budget",
    "temperature",
    "thinking_effort",
    "max_output_tokens",
]
"""The settings a harness may or may not support, as the capability map names them."""


class Capability(BaseModel):
    """Whether a setting works with this harness. The file has more, which the platform reads."""

    support: Literal["yes", "no", "unknown"]
    applied_by: Literal["adapter", "gateway"] | None = None
    """The model gateway applies what every model call carries. Null when it is not supported."""
    reason: str
    """Why, in words a person choosing settings can use."""
    max_characters: int | None = None
    """The largest seed the harness can load, when bounded."""


class Capabilities(BaseModel):
    settings: dict[SettingName, Capability]


def read_capabilities(folder: Path) -> Capabilities:
    return Capabilities.model_validate_json((folder / "capabilities.json").read_bytes())
