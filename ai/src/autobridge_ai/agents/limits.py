"""Agent 상한 — 수리 · 운영 Agent가 함께 쓰는 도구 횟수 · 시간 · 토큰 상한 훅과 시간 제한 실행.

상한은 코드가 센다. 모델 호출 앞에서는 시간 · 토큰을, 도구 호출 앞에서는 횟수 · 시간을 본다. 상한에 걸리면
`stop`에 이유(limit_time · limit_tokens · limit_tools)를 남기고 그 호출을 막는다.
"""

from __future__ import annotations

import threading
import time

from strands import Agent
from strands import hooks as sh


class LimitHooks(sh.HookProvider):
    """도구 횟수 · 시간 · 토큰 상한. 하위 클래스가 before_model · before_tool · after_tool을 정하고 아래 검사를 부른다."""

    def __init__(
        self, *, label: str, max_tools: int, max_seconds: float, max_tokens: int, started: float
    ) -> None:
        self.label = label  # 막을 때 알리는 말의 앞부분 ("수리 상한" · "운영 Agent 상한")
        self.max_tools, self.max_seconds, self.max_tokens = max_tools, max_seconds, max_tokens
        self.started = started
        self.calls = 0
        self.stop = "done"

    def register_hooks(self, registry: sh.HookRegistry, **_) -> None:
        registry.add_callback(sh.BeforeModelCallEvent, self.before_model)
        registry.add_callback(sh.BeforeToolCallEvent, self.before_tool)
        registry.add_callback(sh.AfterToolCallEvent, self.after_tool)

    def before_model(self, event: sh.BeforeModelCallEvent) -> None:
        raise NotImplementedError

    def before_tool(self, event: sh.BeforeToolCallEvent) -> None:
        raise NotImplementedError

    def after_tool(self, event: sh.AfterToolCallEvent) -> None:
        raise NotImplementedError

    def late(self) -> bool:
        return time.monotonic() - self.started >= self.max_seconds

    @staticmethod
    def used_tokens(agent: Agent) -> int:
        return int(agent.event_loop_metrics.accumulated_usage["totalTokens"])

    def check_model(self, event: sh.BeforeModelCallEvent, *, over_tokens: bool) -> None:
        """시간이 지났거나 토큰이 넘으면 이 모델 호출을 막는다 (시간이 먼저)."""
        stop = "limit_time" if self.late() else "limit_tokens" if over_tokens else None
        if stop:
            self.stop, event.cancel = stop, f"{self.label} {stop}"

    def check_tool(self, event: sh.BeforeToolCallEvent) -> bool:
        """도구 호출 하나를 세고, 횟수 · 시간 상한에 걸리면 막고 Agent를 멈춘다. 막았으면 참."""
        self.calls += 1
        stop = (
            "limit_tools" if self.calls > self.max_tools else "limit_time" if self.late() else None
        )
        if stop:
            self.stop, event.cancel_tool = stop, f"{self.label} {stop} — 더 부를 수 없습니다"
            event.agent.cancel()
        return stop is not None


def run_with_deadline(agent: Agent, prompt: str, seconds: float) -> None:
    """훅은 호출 앞에서만 시간을 보므로, 이미 시작한 호출이 길어져도 seconds에 멈추게 Timer로 cancel을 건다."""
    timer = threading.Timer(max(0.0, seconds), agent.cancel)
    timer.start()
    try:
        agent(prompt)
    finally:
        timer.cancel()
