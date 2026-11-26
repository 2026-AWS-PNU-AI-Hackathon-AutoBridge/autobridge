"""read_blocks 성질 — 읽을 포인트는 모두 정확히 한 묶음에, 묶음은 max_read칸 이하 · fc · 지원 조건이 섞이지 않음.

읽을 포인트 = access=read · 쓰기 fc(6) 아님 · 형식 암호가 하나이고 형식표에 있음(F004 · F038). STRING · F040 ·
암호 없음 · 암호 둘은 자료형을 확인하지 못해 묶음에 없고, 규칙 검사가 FORMAT으로 알립니다(docs/ai/features/reading.md 6-2 · 6-8).
"""

from collections import Counter

from hypothesis import given
from hypothesis import strategies as st

from autobridge_ai.contracts.message_models import Point
from autobridge_ai.core.generate import plan_blocks, required_model

TYPES = {1: "uint16", 2: "float32", 4: "float64"}


@st.composite
def points(draw) -> list[Point]:
    n = draw(st.integers(0, 60))
    out = []
    for i in range(n):
        count = draw(st.sampled_from([1, 2, 4]))
        requires = draw(st.sampled_from([None, {"model": "EX"}, {"model": "PRO"}]))
        fmt = draw(st.sampled_from(["F004", "F038", "STRING", "F040", "", "F004 F038"]))
        out.append(
            Point.model_validate(
                {
                    "pointId": f"p{i}",
                    "labelKo": "x",
                    "kind": "unclassified",
                    "unit": "",
                    "source": {
                        "fc": draw(st.sampled_from([3, 4, 6])),
                        "register": 30001 + i,
                        "address": draw(st.integers(0, 400)),
                        "count": count,
                        "type": TYPES[count],
                        "wordOrder": "ABCD",
                    },
                    "transform": {
                        "expr": "raw",
                        "inputs": {"giga": {"fc": 4, "address": 530, "type": "uint16"}},
                    },
                    "bacnet": {
                        "objectType": "analog-input",
                        "instance": i + 1,
                        "units": "no-units",
                    },
                    "confidence": "high",
                    "evidence": {"page": 1, "row": i, "text": f"{30001 + i} 0 4 x - - {fmt} R"},
                    "access": draw(st.sampled_from(["read", "read", "write"])),
                    "range": [],
                    "requires": requires,
                }
            )
        )
    return out


@given(points(), st.integers(4, 124))
def test_every_readable_point_in_exactly_one_block(ps, max_read):
    blocks = plan_blocks(ps, max_read)
    by_id = {p.point_id: p for p in ps}
    seen = Counter(pid for b in blocks for pid in b.point_ids)
    readable = {"F004", "F038"}
    want = {
        p.point_id
        for p in ps
        if p.access == "read"
        and p.source.fc != 6
        and len(codes := set(p.evidence.text.split()[5:-1]) - {"-"}) == 1
        and codes <= readable
    }
    assert set(seen) == want
    assert set(seen.values()) <= {1}
    for b in blocks:
        assert 0 < b.count <= max_read
        for pid in b.point_ids:
            s = by_id[pid].source
            assert s.fc == b.fc and b.start <= s.address
            assert s.address + s.count <= b.start + b.count
            assert required_model(by_id[pid]) == b.model  # 지원 조건이 섞이지 않음
