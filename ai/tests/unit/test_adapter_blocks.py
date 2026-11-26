"""어댑터 묶음 읽기 — 같은 주소 범위에 fc가 여럿이면 fc마다 따로 (계약 v1.1 readBlocks)."""

import copy
import json
from pathlib import Path

from autobridge_ai.twin.adapter import ReadError, read_points

BASE = json.loads(
    (Path(__file__).resolve().parents[1] / "fixtures" / "profile_gimac1000.json").read_text("utf-8")
)["points"][0]


def point(point_id: str, fc: int, address: int) -> dict:
    p = copy.deepcopy(BASE)
    p.update(pointId=point_id, transform={"expr": "raw", "inputs": BASE["transform"]["inputs"]})
    p["source"].update(fc=fc, address=address, type="uint16", count=1)
    return p


def test_block_read_once_per_fc():
    calls = []

    def read(fc, address, count):
        calls.append((fc, address, count))
        return [fc * 10 + i for i in range(count)]

    profile = {"readBlocks": [[0, 2]], "points": [point("a", 4, 0), point("b", 3, 1)]}
    got = read_points(read, profile)
    assert calls == [(3, 0, 2), (4, 0, 2)]  # 묶음을 fc마다 한 번씩, 포인트별 읽기 없음
    assert (got["a"].value, got["b"].value) == (40, 31)


def test_block_with_fc_reads_only_that_fc():
    calls = []

    def read(fc, address, count):
        calls.append((fc, address, count))
        return [fc * 10 + i for i in range(count)]

    profile = {"readBlocks": [[0, 2, 4]], "points": [point("a", 4, 0), point("b", 3, 1)]}
    read_points(read, profile)
    assert calls == [(4, 0, 2), (3, 1, 1)]  # fc3 포인트는 묶음 밖이라 따로


def test_split_blocks_skips_dropped_points_per_fc():
    from autobridge_ai.edge.gateway import split_blocks

    keep = [point("a", 4, 0), point("b", 4, 5), point("c", 3, 0)]
    dropped = [point("x", 4, 3), point("y", 3, 9)]
    assert split_blocks([[0, 10]], keep, dropped) == [[0, 1, 3], [0, 1, 4], [5, 1, 4]]


def test_silent_device_is_not_read_point_by_point():
    """장비가 답하지 않으면(응답 없음) 남은 칸을 하나씩 읽지 않음 — 실제 매뉴얼 프로파일(332포인트)은 칸마다
    시간 초과(1초)를 기다리면 한 번 읽는 데 몇 분이 걸려 게이트웨이의 다른 설비까지 멈춤."""
    calls = []

    def silent(fc, address, count):
        calls.append((fc, address))
        raise ReadError()

    points = [point(f"p{i}", 4, i) for i in range(20)]
    got = read_points(silent, {"readBlocks": [[0, 10], [10, 10]], "points": points})
    assert calls == [(4, 0)] and all(r.error for r in got.values())

    def refused(fc, address, count):  # 예외 코드(잘못된 주소)는 포인트마다 다시 읽음
        calls.append((fc, address))
        raise ReadError(2)

    calls.clear()
    read_points(refused, {"readBlocks": [[0, 10]], "points": points[:3]})
    assert len(calls) == 4
