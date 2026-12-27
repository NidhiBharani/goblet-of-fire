"""One library call. Only our event stream may reach the runner's standard output."""

import json
import sys
from contextlib import redirect_stdout
from importlib import import_module

from contracts import MessageEvent, TrialSpec
from runner.trial import now


def run(spec: TrialSpec) -> None:
    with import_module("agent.model_metadata_http").offline():
        agent = import_module("run_agent").AIAgent(
            model=spec.settings.model,
            provider="custom",
            api_mode="chat_completions",
            base_url=spec.gateway_address,
            api_key=spec.trial_token,
            quiet_mode=True,
            skip_background_review=True,
            enabled_toolsets=["file", "terminal", "code_execution", "memory", "skills"],
        )
        message = MessageEvent(
            type="message", time=now(), sender="user", text=spec.question, reasoning=None
        )
        print(message.model_dump_json(), file=sys.__stdout__, flush=True)
        result = agent.run_conversation(spec.question)
        if result.get("failed"):
            raise RuntimeError("Hermes could not finish the conversation")
        answer = result["final_response"]
        print(
            MessageEvent(
                type="message", time=now(), sender="assistant", text=answer, reasoning=None
            ).model_dump_json(),
            file=sys.__stdout__,
            flush=True,
        )
        print(
            json.dumps(
                {
                    "answer": answer,
                    "usage": {
                        "steps": agent.session_api_calls,
                        "input_tokens": agent.session_input_tokens,
                        "output_tokens": agent.session_output_tokens,
                    },
                }
            ),
            file=sys.__stdout__,
            flush=True,
        )


if __name__ == "__main__":
    with redirect_stdout(sys.stderr):
        run(TrialSpec.model_validate_json(sys.stdin.buffer.read()))
