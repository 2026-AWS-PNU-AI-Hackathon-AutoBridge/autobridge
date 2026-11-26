"""파이프라인 한도 — 단계 코드가 쓰는 시간 · 횟수 · 크기 상한을 한곳에 모은다.

이 중 `MAX_REPAIR`와 `CLAIM_S`는 infra 상태 머신 · Lambda 설정(`infra/lib/stacks/pipeline.ts`의
`MAX_ATTEMPT` · `LONG_TIMEOUT_S`)과 맞아야 한다. 한쪽만 바뀌면 `tests/contract/test_pipeline_limits.py`가 실패한다.
"""

from __future__ import annotations

# 수리 3번이 실패하면 needs_human으로 끝낸다 (docs/backend/data-model.md 상태 전이). infra MAX_ATTEMPT와 같아야 한다.
MAX_REPAIR = 3

# 쪽 묶음의 '읽는 중' 표시(claimedAt)가 이보다 오래되면 끊긴 호출로 보고 다른 호출이 다시 가져간다.
# 묶음을 가져가는 단계(parse · standardize)의 Lambda 제한 시간(infra LONG_TIMEOUT_S, 900초)보다 길어야 한다.
# 짧으면 아직 읽고 있는 느린 묶음을 다른 호출이 가져가 같은 쪽을 두 번 읽는다.
CLAIM_S = 960

# 남은 Lambda 시간이 이보다 적으면 새 묶음을 가져가지 않는다. 묶음 하나(Haiku 16384 토큰 출력, 재시도 포함)를
# 시간 초과 없이 끝낼 여유다. 남은 묶음은 다른 호출이나 Standardize가 이어 읽는다.
GROUP_BUDGET_S = 240

MAX_PAGES = 400  # 이보다 긴 문서는 읽지 않는다 (쪽 그림 · 글자 업로드가 단계 제한 안에 끝나게)
MAX_SOURCE_BYTES = 80 * 1024 * 1024

# 작업 하나가 Bedrock 호출(읽기 · 대조 · 표준 매핑 · 제조사 찾기)에 쓸 수 있는 토큰(입력 + 출력).
# 400쪽 문서를 다시 읽어도 넘지 않는 크기다.
JOB_TOKEN_LIMIT = 5_000_000

SHEET_TEXT_ROWS = 3000  # Excel 시트 글자로 남기는 줄 수 (Agent가 근거로 읽음)

REGRESSION_MARGIN_S = 60  # 정기 시험은 남은 시간이 이만큼일 때 다음 프로파일을 시작하지 않는다
