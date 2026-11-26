"""계약(infra/contracts)에서 자동 생성한 모델. `uv run poe gen-models`로 다시 만들고 결과를 커밋합니다.

- internal_models: openapi.internal.json (ai-api I1~I8)
- message_models: messages.schema.json (Telemetry · Command · PipelineInput · StepOutput · ProfileDoc)

칸 이름은 snake_case, JSON 별칭은 camelCase이고 둘 다 받습니다 (populate_by_name).
내보낼 때는 `model_dump(by_alias=True, mode="json")`.
"""
