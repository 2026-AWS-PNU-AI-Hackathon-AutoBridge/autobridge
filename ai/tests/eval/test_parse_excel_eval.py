"""실제 Bedrock(읽기 모델)이 합성 영어 레지스터 목록의 열 의미를 맞게 고르는지. AWS 자격 증명 필요."""

import openpyxl
import pytest

from autobridge_ai.core.parse_excel import parse_excel_manual

pytestmark = pytest.mark.eval


def test_column_roles_on_english_list(tmp_path):
    wb = openpyxl.Workbook()
    for r in [
        ["PM5300 Modbus Register List"],
        ["Register", "Name", "Units", "Data Type", "Size", "Access", "Scale"],
        [3000, "Current A", "A", "FLOAT32", 2, "RO", None],
        [3020, "Current Avg", "A", "FLOAT32", 2, "RO", None],
        [3110, "Frequency", "Hz", "FLOAT32", 2, "RO", None],
        [3204, "Active Energy Delivered", "Wh", "INT64", 4, "RO", None],
    ]:
        wb.active.append(r)
    wb.save(path := tmp_path / "pm.xlsx")
    got = parse_excel_manual(path)
    assert not got.ai_failed
    cols = got.columns
    assert (cols["register"], cols["name"], cols["unit"], cols["format"]) == (0, 1, 2, 3)
    assert cols["access"] == 5
    assert cols["byte"] is None  # Size는 레지스터 수 → byte 아님
    assert [r.register_ for r in got.rows] == ["3000", "3020", "3110", "3204"]
