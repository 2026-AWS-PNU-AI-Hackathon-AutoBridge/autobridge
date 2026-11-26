"""쪽 묶음 점유 — ParsePages Map이 같은 문서를 동시에 여러 번 불러도 묶음마다 한 번만 읽게 한다.

점유 표시는 extract.json 안에 `{"claimedAt": 초}`로 적는다. 쓰기는 모두 `s3.update_json`(If-Match)이라
동시에 같은 묶음을 고른 두 호출 중 하나만 성공한다. 표시가 `CLAIM_S`보다 오래되면 Lambda 제한 시간에 끊긴
호출로 보고 다른 호출이 다시 가져간다.
"""

from __future__ import annotations

import time
from typing import Any

from autobridge_ai.pipeline.limits import CLAIM_S
from autobridge_ai.store import s3


def is_free(slot: dict[str, Any] | None, now: float) -> bool:
    """아무도 가지지 않았거나, 가진 호출의 표시(claimedAt)가 `CLAIM_S`보다 오래됐으면 참이다."""
    return slot is None or now - slot.get("claimedAt", now) > CLAIM_S


def claim_group(key: str, n: int) -> int | None:
    """아직 아무도 읽지 않는 묶음 하나에 '읽는 중' 표시를 적고 그 번호를 돌려준다. 없으면 None."""
    got: list[int] = []

    def take(x: dict[str, Any]) -> None:
        got.clear()
        now = time.time()
        for i in range(n):
            if is_free(x["reads"].get(str(i)), now):
                x["reads"][str(i)] = {"claimedAt": now}
                got.append(i)
                return

    s3.update_json(key, take)
    return got[0] if got else None


def claim_combine(key: str) -> bool:
    """묶음이 모두 모였고 대조 결과가 아직 없을 때 대조 실행권(combining)을 가져간다. 한 호출만 참을 받는다."""
    got: list[bool] = []

    def take(x: dict[str, Any]) -> None:
        got.clear()
        if "parse" not in x and is_free(x.get("combining"), now := time.time()):
            x["combining"] = {"claimedAt": now}
            got.append(True)

    s3.update_json(key, take)
    return bool(got)
