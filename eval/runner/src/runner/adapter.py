"""The one interface between the platform and a harness (HAR-01).

A harness declares a command or provides an `Adapter(HarnessAdapter)` class in `adapter.py`.
The runner calls the operations in the order they are written here, and does everything that is the
same for every harness: the workspace, the session, limit and error events, the output and the exit
code.
"""

from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Protocol

from contracts import (
    MemoryLoaded,
    MemoryWritten,
    MessageEvent,
    SkillOffered,
    SkillUsed,
    ToolCall,
    ToolResult,
    TrialSpec,
)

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


@dataclass(frozen=True)
class Capability:
    """Whether a setting works with this harness."""

    supported: bool
    applied_by: Literal["adapter", "gateway"] | None
    """The model gateway applies what every model call carries. Null when it is not supported."""
    reason: str
    """Why, in words a person choosing settings can use."""
    max_characters: int | None = None
    """The largest seed the harness can load, when bounded."""


type SessionEvent = (
    MessageEvent | ToolCall | ToolResult | MemoryLoaded | MemoryWritten | SkillOffered | SkillUsed
)
"""What an adapter reports as it happens. The runner and the model gateway write the others."""


@dataclass(frozen=True)
class Finished:
    """The harness finished by itself."""


@dataclass(frozen=True)
class BudgetReached:
    """The model gateway refused a call because a budget was spent."""

    limit: Literal["steps", "tokens"]


@dataclass(frozen=True)
class Failed:
    """The session ended on an error."""

    fault: Literal["harness", "provider", "container"]
    where: str
    message: str


@dataclass(frozen=True)
class Usage:
    """What the harness itself counted. The model gateway's own record decides budgets and cost."""

    steps: int
    """Model calls that were answered."""
    input_tokens: int
    output_tokens: int


@dataclass(frozen=True)
class Report:
    """How the last session went."""

    ending: Finished | BudgetReached | Failed
    usage: Usage


class HarnessAdapter(Protocol):
    """One harness, for one trial."""

    def capabilities(self) -> Mapping[SettingName, Capability]:
        """Every setting, and whether this harness supports it. Works outside a trial too."""
        ...

    def prepare(self, spec: TrialSpec, home: Path, workspace: Path) -> str:
        """Makes the harness ready to run unattended, and returns the version it reports itself.

        Its only model provider is the address in the spec, with the trial's token as its key.
        """
        ...

    def run_session(self, question: str) -> Iterator[SessionEvent]:
        """Gives the harness the question, and yields what it does until it has ended.

        When this stops, nothing the harness started is still running.
        """
        ...

    def cancel(self) -> None:
        """Stops the harness and everything it started, within a few seconds.

        Called from another thread, at any time, more than once. A session that has not started when
        this is called never starts.
        """
        ...

    def report(self) -> Report:
        """How the session ended, whose fault an error was, and what was used."""
        ...

    def collect(self) -> str | None:
        """The final answer. The runner adds the files changed in the workspace."""
        ...

    def clean_up(self) -> None:
        """Removes what must not outlive the trial, such as the token. Called however it ended."""
        ...


type AdapterFactory = Callable[[], HarnessAdapter]
