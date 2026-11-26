"""단위 시험 공용 — 읽기 시험용 합성 문서, 가짜 Bedrock · 모델, 소켓 없는 가상 시험.

실제 매뉴얼(GIMAC)은 레포에 두지 않고 AUTOBRIDGE_GIMAC_PDF로 받는다. 실제 Modbus TCP 가상 미터를 띄우는 시험은
tests/integration/에 있다.
"""

import json
from collections.abc import AsyncIterator
from functools import partial
from itertools import count
from pathlib import Path
from typing import Any

import pytest
from moto import mock_aws
from strands.models import Model
from tests.support import ddb_resource

from autobridge_ai.twin.run_twin_test import direct_link, run_twin_test

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"
HEADER = ["REGISTER", "ADDRESS", "BYTE", "REGISTER NAME", "RANGE", "UNIT", "FORMAT", "R/W", "SWAP"]
# 마지막 칸 머리글은 'R/W'(모르는 머리글)로 두어 버려지는지 함께 봅니다.
ROWS = [
    ["1", "0", "2", "Wh RESET", "-", "-", "F001", "W", "-"],
    ["30001", "0", "4", "Avg Voltage", "0 ~ 999.9k", "V", "F004", "R", "O"],
    ["30003", "2", "4", "Avg Current", "0 ~ 999.9k", "A", "F004", "R", "O"],
    ["30005", "4", "4", "Active Power", "0 ~ 999.9k", "W", "F004", "R", "O"],
]


def _esc(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _table_stream(rows: list[list[str]], top: float = 740) -> str:
    """선으로 그린 표 + Helvetica 글자 (pdfplumber의 선 기준 표 찾기에 걸리게)."""
    width, height, left = 60, 16, 30
    ops = ["0.5 w"]
    for i in range(len(rows) + 1):
        y = top - i * height
        ops.append(f"{left} {y} m {left + width * len(rows[0])} {y} l S")
    for j in range(len(rows[0]) + 1):
        x = left + j * width
        ops.append(f"{x} {top} m {x} {top - height * len(rows)} l S")
    for i, cells in enumerate(rows):
        for j, cell in enumerate(cells):
            x, y = left + j * width + 3, top - (i + 1) * height + 5
            ops.append(f"BT /F1 7 Tf {x} {y} Td ({_esc(cell)}) Tj ET")
    return "\n".join(ops)


def make_pdf(path: Path, streams: list[str]) -> Path:
    """쪽마다 내용 스트림 하나인 가장 작은 PDF를 씁니다 (xref 오프셋 계산 포함)."""
    n = len(streams)
    objs = ["<< /Type /Catalog /Pages 2 0 R >>"]
    kids = " ".join(f"{4 + 2 * i} 0 R" for i in range(n))
    objs.append(f"<< /Type /Pages /Kids [{kids}] /Count {n} >>")
    objs.append("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    for i, stream in enumerate(streams):
        objs.append(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {5 + 2 * i} 0 R >>"
        )
        objs.append(f"<< /Length {len(stream.encode())} >>\nstream\n{stream}\nendstream")
    out = b"%PDF-1.4\n"
    offsets = []
    for num, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += f"{num} 0 obj\n{body}\nendobj\n".encode()
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += "".join(f"{o:010d} 00000 n \n" for o in offsets).encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    path.write_bytes(out)
    return path


@pytest.fixture(autouse=True)
def direct_twin(monkeypatch: pytest.MonkeyPatch) -> None:
    """파이프라인 TwinTest 단계 · 수리 Agent의 가상 시험을 소켓 없이 돌린다 (시나리오 · 검사는 같음)."""
    fast = partial(run_twin_test, link=direct_link)
    monkeypatch.setattr("autobridge_ai.pipeline.steps.twintest.run_twin_test", fast)
    monkeypatch.setattr("autobridge_ai.agents.repair_agent.run_twin_test", fast)


@pytest.fixture
def text_pdf(tmp_path: Path) -> Path:
    """3쪽: 1쪽 표(머리글 + 2줄), 2쪽 글자만, 3쪽 머리글 없는 이어진 표(2줄)."""
    prose = (
        "BT /F1 10 Tf 30 700 Td (" + _esc("Format detail: F004 = IEEE754 float " * 3) + ") Tj ET"
    )
    return make_pdf(
        tmp_path / "text.pdf",
        [_table_stream([HEADER, *ROWS[:2]]), prose, _table_stream(ROWS[2:])],
    )


@pytest.fixture
def repeated_pdf(tmp_path: Path) -> Path:
    """같은 번호가 여러 줄인 2쪽: 1쪽 30001 두 줄(V · kV), 2쪽 30001 한 줄 (모드별 표 흉내)."""
    p1 = [HEADER, ROWS[1], [*ROWS[1][:5], "kV", *ROWS[1][6:]]]
    p2 = [HEADER, [*ROWS[1][:3], "Voltage L-N", *ROWS[1][4:]]]
    return make_pdf(tmp_path / "repeated.pdf", [_table_stream(p1), _table_stream(p2)])


# 핵심 값 4개(가상 미터 GIMAC 번지) — 파이프라인 A4 → review 시험용
CORE_ROWS = [
    ["30001", "0", "4", "Avg Voltage", "0 ~ 999.9k", "V", "F004", "R", "O"],
    ["30003", "2", "4", "Avg Current", "0 ~ 999.9k", "A", "F004", "R", "O"],
    ["30025", "24", "4", "Total Active Power", "-999.9k ~ 999.9k", "W", "F004", "R", "O"],
    ["30033", "32", "4", "Active Energy", "0 ~ 999,999,999.9", "Wh", "F004", "R", "O"],
]


@pytest.fixture
def core_rows() -> list[list[str]]:
    return [list(r) for r in CORE_ROWS]


@pytest.fixture
def core_pdf(tmp_path: Path) -> Path:
    """1쪽 표(머리글 + 핵심 값 4줄) + 2쪽 글자만."""
    prose = "BT /F1 10 Tf 30 700 Td (" + _esc("Format detail: F004 = IEEE754 float " * 3)
    return make_pdf(tmp_path / "core.pdf", [_table_stream([HEADER, *CORE_ROWS]), prose + ") Tj ET"])


@pytest.fixture
def core_pdf_pages(tmp_path: Path):
    """핵심 값 표가 n쪽 모두에 있는 PDF를 만드는 함수 (쪽 묶음 여러 개)."""
    return lambda n: make_pdf(tmp_path / f"core{n}.pdf", [_table_stream([HEADER, *CORE_ROWS])] * n)


@pytest.fixture
def scanned_pdf(tmp_path: Path) -> Path:
    """글자 없이 사각형만 있는 2쪽 (스캔 PDF 흉내)."""
    box = "0.5 g 50 50 500 700 re f"
    return make_pdf(tmp_path / "scan.pdf", [box, box])


class FakeBedrock:
    """Converse만 흉내 내는 가짜 Bedrock. reply(kw) → 응답 본문(dict · 글자) 또는 (본문, stopReason)."""

    def __init__(self, reply):
        self.reply = reply
        self.calls: list[dict] = []

    def converse(self, **kw):
        self.calls.append(kw)
        out = self.reply(kw)
        body, stop = out if isinstance(out, tuple) else (out, "end_turn")
        text = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)
        return {
            "output": {"message": {"role": "assistant", "content": [{"text": text}]}},
            "stopReason": stop,
            "usage": {"inputTokens": 100, "outputTokens": 50, "totalTokens": 150},
        }

    @staticmethod
    def rows_from_code(pdf, pages: list[int], edit=None) -> dict:
        """코드 추출을 AI 답 모양으로 (쪽은 첨부 문서 기준). edit(줄)이 None을 내면 그 줄을 뺌."""
        from autobridge_ai.core.parse_pdf import FIELDS, extract_code_rows

        rows = []
        for r in extract_code_rows(pdf):
            if r.page in pages:
                d = {"page": pages.index(r.page) + 1}
                d |= {f: getattr(r, "register_" if f == "register" else f) or "" for f in FIELDS}
                if edit is None or (d := edit(d)) is not None:
                    rows.append(d)
        return {"rows": rows}

    @staticmethod
    def pages(kw: dict) -> list[int]:
        """요청의 문서 이름 pages-{쪽}-{쪽}…에서 보낸 쪽 번호를 읽습니다."""
        _, *pages = kw["messages"][0]["content"][0]["document"]["name"].split("-")
        return [int(p) for p in pages]


@pytest.fixture
def fake_bedrock() -> type[FakeBedrock]:
    return FakeBedrock


VENDOR_HEADER = ["Register Address", "Description", "Data Type", "Units"]
VENDOR_ROWS = [["3000", "Current A", "Float32", "A"], ["3002", "Current B", "Float32", "A"]]


@pytest.fixture
def vendor_pdf(tmp_path: Path) -> Path:
    """아는 머리글(HEADERS)이 없는 다른 제조사 양식: 1쪽 글자만, 2쪽 선으로 그린 레지스터 표."""
    prose = "BT /F1 10 Tf 30 700 Td (" + _esc("Communication settings and wiring notes " * 3)
    return make_pdf(
        tmp_path / "vendor.pdf", [prose + ") Tj ET", _table_stream([VENDOR_HEADER, *VENDOR_ROWS])]
    )


@pytest.fixture
def mixed_pdf(tmp_path: Path) -> Path:
    """혼합 양식 2쪽: 1쪽 아는 머리글 표(2줄), 2쪽 아는 머리글이 없는 레지스터 표(2줄)."""
    return make_pdf(
        tmp_path / "mixed.pdf",
        [_table_stream([HEADER, *ROWS[1:3]]), _table_stream([VENDOR_HEADER, *VENDOR_ROWS])],
    )


@pytest.fixture
def other_table_pdf(tmp_path: Path) -> Path:
    """번호 열쇠말이 없는 표만 있는 1쪽 (레지스터 표 후보 아님)."""
    return make_pdf(
        tmp_path / "other.pdf",
        [_table_stream([["Item", "Value", "Note"], ["Model", "PM-01 meter", "main panel"]])],
    )


@pytest.fixture
def continued_vendor_pdf(tmp_path: Path) -> Path:
    """모르는 머리글 표가 1~3쪽에 걸침(머리글은 1쪽에만), 4쪽은 열 수가 다르지만 번호로 시작하는 표."""
    more = [[str(3004 + 2 * i), f"Power {i}", "Float32", "W"] for i in range(4)]
    return make_pdf(
        tmp_path / "continued.pdf",
        [
            _table_stream([VENDOR_HEADER, *VENDOR_ROWS]),
            _table_stream(more[:2]),
            _table_stream(more[2:]),
            _table_stream([["3020", "Energy", "kWh"], ["3022", "Energy rev", "kWh"]]),
        ],
    )


@pytest.fixture
def text_only_pdf(tmp_path: Path) -> Path:
    """표 선 없이 글자만 있는 2쪽."""
    prose = "BT /F1 10 Tf 30 700 Td (" + _esc("Register 3000 Current A Float32 " * 3) + ") Tj ET"
    return make_pdf(tmp_path / "plain.pdf", [prose, prose])


@pytest.fixture
def comm_pdf(tmp_path: Path) -> Path:
    """2쪽: 1쪽 통신 설정 글(baud 38400 · parity none · slave 1), 2쪽 레지스터 표 (I1 요청 이해용)."""
    prose = "BT /F1 10 Tf 30 700 Td (" + _esc("Communication default: baud 38400 parity none slave 1") + ") Tj ET"  # fmt: skip
    return make_pdf(tmp_path / "comm.pdf", [prose, _table_stream([HEADER, *ROWS[:2]])])


@pytest.fixture
def tests_table(clean_env):
    """moto autobridge_tests (PK scope · SK metric)."""
    for key in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"):
        clean_env.setenv(key, "testing")
    with mock_aws():
        yield ddb_resource(region_name="ap-northeast-2").create_table(
            TableName="autobridge_tests",
            KeySchema=[
                {"AttributeName": "scope", "KeyType": "HASH"},
                {"AttributeName": "metric", "KeyType": "RANGE"},
            ],
            AttributeDefinitions=[
                {"AttributeName": "scope", "AttributeType": "S"},
                {"AttributeName": "metric", "AttributeType": "S"},
            ],
            BillingMode="PAY_PER_REQUEST",
        )


ENERGY = ["energy_active_import", "energy_reactive_import", "energy_apparent", "energy_active_export", "energy_reactive_export"]  # fmt: skip
GIGA_ROW = "30033 32 4 순방향유효전력량 0 ~ 999,999,999.9 Wh F004 R O 전력량 Read 시 Giga 카운터 값(30531)을 합산 필요"  # fmt: skip


class FakeModel(Model):
    """턴마다 정해진 도구 호출을 냅니다. 목록이 끝나면 글로 답하고 멈춥니다."""

    def __init__(self, turns: list[list[tuple[str, dict]]], tokens: int | list[int] = 150) -> None:
        self.turns, self.tokens, self.ids, self.prompts = list(turns), tokens, count(), []

    def update_config(self, **_): ...

    def get_config(self):
        return {}

    def structured_output(self, *a, **k):  # pragma: no cover
        raise NotImplementedError

    async def stream(
        self, messages, tool_specs=None, system_prompt=None, **_
    ) -> AsyncIterator[Any]:  # 계약 StreamEvent 모양의 dict
        self.prompts.append(json.dumps(messages, ensure_ascii=False))
        calls = self.turns.pop(0) if self.turns else []
        yield {"messageStart": {"role": "assistant"}}
        for name, args in calls:
            start = {"toolUse": {"toolUseId": f"t{next(self.ids)}", "name": name}}
            yield {"contentBlockStart": {"start": start}}
            yield {"contentBlockDelta": {"delta": {"toolUse": {"input": json.dumps(args)}}}}
            yield {"contentBlockStop": {}}
        if not calls:
            yield {"contentBlockDelta": {"delta": {"text": "끝"}}}
            yield {"contentBlockStop": {}}
        yield {"messageStop": {"stopReason": "tool_use" if calls else "end_turn"}}
        n = self.tokens.pop(0) if isinstance(self.tokens, list) else self.tokens  # 호출마다 다르게
        usage = {"inputTokens": n, "outputTokens": 0, "totalTokens": n}
        yield {"metadata": {"usage": usage, "metrics": {"latencyMs": 1}}}


def _patch(ids, name, value, page, text):
    args = {"point_ids": ids, "name": name, "value": value, "page": page, "text": text}
    return ("patch_profile", args | {"reason": "근거대로"})


@pytest.fixture
def fake_model() -> type[FakeModel]:
    return FakeModel


@pytest.fixture
def fix_turns() -> dict[str, list]:
    """고장 → 가짜 모델의 수리 순서 (값 4개가 모두 터무니없음 · 전력량 하나만 틀림)."""
    swap = "41022 1021 2 Ethernet Module Swap 여부"
    giga = "(raw + giga * 1e9) * 0.001"
    return {
        "word_swap": [
            [("read_manual_page", {"page": 6})],
            [_patch(["*"], "wordOrder", "ABCD", 6, swap)],
            [("run_twin_test", {})],
        ],
        "giga_missing": [
            [("read_manual_page", {"page": 1})],
            [_patch(ENERGY, "expr", giga, 1, GIGA_ROW)],  # 에너지 포인트 5개 모두
            [("validate_profile", {})],
            [("run_twin_test", {})],
        ],
    }
