"""Lambda 핸들러 진입점 — steps 이미지의 명령 `autobridge_ai.pipeline.handlers.<이름>`.

infra(`infra/lib/stacks/pipeline.ts`)는 Lambda마다 이 모듈의 함수 이름을 고른다. 단계 코드는
`pipeline/steps/`에 단계마다 하나씩 있고, 여기서는 이름만 다시 내보낸다. 이름이 어긋나면
`tests/contract/test_step_handlers.py`가 실패한다.

- 상태 머신 단계 9개: inspect · parse · standardize · validate · generate · twintest · repair · finish · fail
- 정기 시험 단독 진입점: regression (입력은 twintest와 같은 모양, entry=regression)
- 경보 Lambda `autobridge-alert`: alert

단계 입력은 PipelineInput 칸에 앞 단계 StepOutput을 덮은 dict이고 출력은 StepOutput이다. 큰 데이터는 S3
`jobs/{jobId}/extract.json` · `profile.draft.json`으로만 주고받는다. 흐름은 docs/ai/pipeline.md에 있다.
"""

from __future__ import annotations

from typing import Any

from autobridge_ai.pipeline.steps.fail import fail
from autobridge_ai.pipeline.steps.finish import finish
from autobridge_ai.pipeline.steps.generate import generate
from autobridge_ai.pipeline.steps.inspect import inspect
from autobridge_ai.pipeline.steps.parse import parse
from autobridge_ai.pipeline.steps.repair import repair
from autobridge_ai.pipeline.steps.standardize import standardize
from autobridge_ai.pipeline.steps.twintest import regression, twintest
from autobridge_ai.pipeline.steps.validate import validate

__all__ = [
    "alert",
    "fail",
    "finish",
    "generate",
    "inspect",
    "parse",
    "regression",
    "repair",
    "standardize",
    "twintest",
    "validate",
]


def alert(event: dict[str, Any], context: Any = None) -> dict[str, Any]:
    """경보 Lambda `autobridge-alert` 진입점. 처리는 `pipeline/alert.handler`가 한다."""
    from autobridge_ai.pipeline import alert as alerts

    return alerts.handler(event, context)
