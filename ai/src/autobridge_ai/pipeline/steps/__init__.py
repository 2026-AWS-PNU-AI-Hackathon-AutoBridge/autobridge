"""파이프라인 단계 — 단계마다 모듈 하나. Lambda 핸들러 이름은 `pipeline/handlers.py`가 다시 내보낸다.

순서: inspect → parse(ParsePages Map) → standardize → validate → generate → twintest → (repair → validate …)
→ finish. 어느 단계든 오류면 fail.
"""
