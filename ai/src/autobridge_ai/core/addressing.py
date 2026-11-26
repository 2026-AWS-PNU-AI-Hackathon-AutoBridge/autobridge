"""문서 전체의 주소 체계 판별 — 표의 두 번호 · 주소 열이 어떤 관계인지 줄들의 다수결로 정합니다 (코드 100%).

매뉴얼마다 번호 · 주소를 다르게 적습니다.
- Modicon 번호 + 0부터 센 주소 (GIMAC 30001/0 · EM24 300001/0000h) → 번호 범위가 읽기 명령(fc)을 정함
- 같은 주소를 16진 · 10진 두 열로 (ABB 'Register (Hex)' 5000 = 'Reg (Dec)' 20480, AcuRev 2000H = 8192)
- 1부터 센 번호 + 0부터 센 주소 (번호 = 주소 + 1)
- 번호 한 열만 (Rootech: 1부터 센 번호, Offset 표는 기준 번호 + Offset) → 문서 규칙(core/numbering)으로
열의 진법은 그 쪽(시트) 안 같은 열의 다른 칸 표기(h · 0x · A~F)로 정합니다 — Excel이 '5000'을 숫자로 저장해도 16진 열이면 16진.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from autobridge_ai.core.notation import has_hex_mark, parse_address
from autobridge_ai.core.numbering import FCS, Numbering, modicon
from autobridge_ai.core.parse_pdf import TableRow
from autobridge_ai.core.validate import register_to_address

MODICON_MIN = 10001  # 이보다 작은 번호는 접두 없는 번호일 수 있어 Modicon 판정의 표로 쓰지 않음


@dataclass(frozen=True)
class Resolved:
    register: (
        int  # 계약 source.register (Modicon 5 · 6자리 — 문서에 번호가 없으면 주소로 만든 번호)
    )
    address: int
    fcs: frozenset[int]
    inferred: bool  # 줄만으로 확인하지 못하고 문서 규칙(가정 포함)으로 정함 → 현장 확인 항목
    assumed: bool | None = None  # 규칙에 가정이 섞임 → 확인 필요 (None이면 inferred와 같음)

    @property
    def unsure(self) -> bool:
        return self.inferred if self.assumed is None else self.assumed


@dataclass(frozen=True)
class AddressPlan:
    relation: str | None  # modicon · same · plus_one (두 열), None (한 열 — numbering)
    hex_columns: frozenset[tuple[int, str]]  # (쪽, 칸) — 16진 열
    numbering: Numbering | None
    # 번호만 있는 줄에 0번이 있는 쪽(시트) — 그 쪽의 번호 열은 1부터일 수 없음 (다른 표는 그대로)
    zero_pages: frozenset[int] = frozenset()

    def numbers(self, row: TableRow) -> tuple[int | None, int | None]:
        """줄의 (번호, 주소) 수. Offset 표는 번호 = 기준 번호 + Offset."""
        a = parse_address(row.register_, (row.page, "register") in self.hex_columns)
        b = parse_address(row.address, (row.page, "address") in self.hex_columns)
        if row.base is not None and a is not None:
            a += row.base
        return a, b

    def resolve(self, row: TableRow) -> Resolved | str:
        """줄 → 번호 · 주소 · fc. 정하지 못하면 사유."""
        a, b = self.numbers(row)
        if a is None and b is None:
            return "번호 · 주소 칸이 없습니다"
        if a is not None and b is not None:
            return self._two(a, b, row)
        if (
            self.relation is not None or self.numbering is None
        ):  # 두 열 표에서 한쪽만 · 문서 규칙 없음
            if a is None:
                return f"주소 {row.address}만 있고 매뉴얼 번호가 없어 읽기 명령(fc)을 정하지 못했습니다"
            return (
                f"번호 {row.register_}만 있고 주소 칸이 없어 번호 체계(주소 = 번호 − 첫 번호)를 "
                "확인하지 못했습니다"
            )
        t = register_to_address(a) if a is not None and row.base is None else None
        rule = self.numbering
        if (
            t and a is not None and a >= MODICON_MIN and rule.fc in t[1]
        ):  # 40001처럼 fc와 맞는 Modicon 번호
            return Resolved(a, t[0], frozenset(t[1]), True, rule.assumed)
        if (
            a is not None and b is None and row.page in self.zero_pages
        ):  # 0번이 있는 번호 열은 0부터
            return Resolved(modicon(rule.fc, a), a, frozenset(FCS[rule.fc]), True, True)
        got = rule.resolve(None if a is None else str(a), None if b is None else str(b))
        if got is None:
            return f"번호 {row.register_}를 문서 규칙으로도 주소로 바꾸지 못했습니다"
        documented = rule.documents(register_only=a is not None and b is None)
        return Resolved(got[0], got[1], frozenset(got[2]), True, not documented)

    def _two(self, a: int, b: int, row: TableRow) -> Resolved | str:
        if self.relation == "modicon":
            t = register_to_address(a)
            if t and t[0] == b:
                return Resolved(a, b, frozenset(t[1]), False)
            return f"번호 {row.register_} → 주소 {t[0] if t else '?'}인데 표의 주소는 {row.address}입니다"
        address = {"same": b if a == b else None, "plus_one": _plus_one(a, b)}.get(
            self.relation or ""
        )
        if address is None:
            return f"번호 {row.register_} · 주소 {row.address}가 문서의 주소 체계({self.relation})와 맞지 않습니다"
        if self.numbering is None:
            return "주소는 확인했지만 읽기 명령(fc)을 정할 문서 규칙이 없습니다"
        fc = self.numbering.fc
        return Resolved(modicon(fc, address), address, frozenset(FCS[fc]), self.numbering.assumed)


def _plus_one(a: int, b: int) -> int | None:
    return b if a == b + 1 else a if b == a + 1 else None


def _relations(a: int, b: int) -> set[str]:
    found = set()
    if a >= MODICON_MIN and (t := register_to_address(a)) and t[0] == b:
        found.add("modicon")
    if a == b:
        found.add("same")
    if _plus_one(a, b) is not None:
        found.add("plus_one")
    return found


def _hex_columns(rows: Iterable[TableRow]) -> frozenset[tuple[int, str]]:
    out = set()
    for r in rows:
        for field, value in (("register", r.register_), ("address", r.address)):
            if has_hex_mark(value):
                out.add((r.page, field))
    return frozenset(out)


def plan_addresses(rows: Sequence[TableRow], numbering: Numbering | None) -> AddressPlan:
    """두 열이 다 있는 줄이 한 열만 있는 줄보다 많으면 두 열의 관계를 다수결로(같은 표가 여럿이면 가장 많은 관계),
    아니면 한 열 표 — 문서 규칙(numbering)으로."""
    hexes = _hex_columns(rows)
    probe = AddressPlan(None, hexes, numbering)
    votes: Counter[str] = Counter()
    both = one = 0
    for r in rows:
        a, b = probe.numbers(r)
        if a is not None and b is not None:
            both += 1
            votes.update(_relations(a, b))
        elif a is not None or b is not None:
            one += 1
    zero = frozenset(  # 번호만 있는 줄 중 0번 (Offset 표의 기준 번호를 더하기 전)
        r.page
        for r in rows
        if r.base is None and parse_address(r.register_) == 0 and parse_address(r.address) is None
    )
    if both > one and votes:
        order = (
            "modicon",
            "same",
            "plus_one",
        )  # 표가 같은 수를 설명하면 앞 관계 (번호 범위가 fc까지 알려 줌)
        best = max(order, key=lambda k: (votes[k], -order.index(k)))
        return AddressPlan(best, hexes, numbering)
    return AddressPlan(None, hexes, numbering, zero_pages=zero)
