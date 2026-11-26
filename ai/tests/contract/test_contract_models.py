"""생성 모델이 docs/contracts의 스키마 · 예시와 맞는지 (uv run pytest -m contract)."""

import inspect

import pytest
from pydantic import BaseModel

from autobridge_ai.contracts import internal_models as im
from autobridge_ai.contracts import message_models as mm

pytestmark = pytest.mark.contract


def _schema_name(media: dict) -> str:
    return media["schema"]["$ref"].rsplit("/", 1)[-1]


def _internal_cases(load_contract):
    spec = load_contract("openapi.internal.json")
    examples = load_contract("examples.json")["internal"]
    for methods in spec["paths"].values():
        for op in methods.values():
            for kind, payload in examples[op["operationId"]].items():
                if kind == "request":
                    media = op["requestBody"]["content"]["application/json"]
                else:
                    media = next(
                        c
                        for r in op["responses"].values()
                        for c in r.get("content", {}).values()
                        if "example" in c
                    )
                yield op["operationId"], kind, _schema_name(media), payload


def _round_trip(model: type[BaseModel], payload: dict) -> None:
    """예시에 없는 선택 칸(예: v1.2 PipelineInput.dryRun)은 다시 쓸 때도 넣지 않음 (exclude_unset)."""
    dumped = model.model_validate(payload).model_dump(
        by_alias=True, mode="json", exclude_unset=True
    )
    assert dumped == payload


def test_every_schema_has_a_generated_model(load_contract):
    internal = set(load_contract("openapi.internal.json")["components"]["schemas"])
    messages = set(load_contract("messages.schema.json")["$defs"])
    assert internal <= {n for n, _ in inspect.getmembers(im, inspect.isclass)}
    assert messages <= {n for n, _ in inspect.getmembers(mm, inspect.isclass)}


def test_internal_examples_round_trip(load_contract):
    cases = list(_internal_cases(load_contract))
    assert {op for op, *_ in cases} == {f"I{i}" for i in range(1, 9)}
    for op, kind, name, payload in cases:
        try:
            _round_trip(getattr(im, name), payload)
        except Exception as exc:  # 어느 API의 어느 쪽인지 보이게
            raise AssertionError(f"{op} {kind} ({name}) 규약 틀림: {exc}") from exc


def test_message_examples_round_trip(load_contract):
    for name, payload in load_contract("examples.json")["messages"].items():
        _round_trip(getattr(mm, name), payload)
