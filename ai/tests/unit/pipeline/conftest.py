"""파이프라인 단계 시험 공용 — moto(DynamoDB · S3) + 가짜 Bedrock · 가짜 수리 Agent.

가상 시험(twintest)은 tests/unit/conftest.py의 `direct_twin`이 소켓 없이 돌린다. 실제 Modbus TCP 서버를 띄우는
흐름은 tests/integration/test_pipeline_modbus.py에 있다.
"""

from __future__ import annotations

import json

import boto3
import openpyxl
import pytest
from moto import mock_aws
from tests.unit.pipeline.support import COLUMNS, EXCEL_HEADER, GIGA_NOTE, GIGA_ROW, PICK

from autobridge_ai.core.standardize import UNMAPPED


@pytest.fixture
def core_xlsx(tmp_path, core_rows):
    """핵심 값 4줄 Excel 매뉴얼 (PDF fixture와 같은 줄, 속성 열 R/W 포함)."""
    wb = openpyxl.Workbook()
    sheet = wb.active
    assert sheet is not None
    rows = [[*r, GIGA_NOTE if r[0] == "30033" else ""] for r in core_rows]
    for row in [EXCEL_HEADER, *rows, GIGA_ROW]:
        sheet.append(row)
    wb.save(path := tmp_path / "core.xlsx")
    return path


@pytest.fixture
def aws(clean_env, create_table, core_pdf, core_xlsx):
    """Spring이 A4에서 만든 것처럼: queued 작업 · 올린 매뉴얼 (uploads/{docKey}/source.{ext})."""
    clean_env.setenv("AWS_DEFAULT_REGION", "ap-northeast-2")
    with mock_aws():
        create_table("autobridge_jobs", "jobId")
        create_table("autobridge_job_points", "jobId", "pointId")
        create_table("autobridge_traces", "jobId", "sk")
        create_table("autobridge_job_logs", "jobId", "seq")
        create_table("autobridge_tests", "scope", "metric")
        s3 = boto3.client("s3")
        s3.create_bucket(
            Bucket="autobridge-local",
            CreateBucketConfiguration={"LocationConstraint": "ap-northeast-2"},
        )
        for key, path in (("doc_1/source.xlsx", core_xlsx), ("doc_2/source.pdf", core_pdf)):
            s3.put_object(Bucket="autobridge-local", Key=f"uploads/{key}", Body=path.read_bytes())
        yield s3


@pytest.fixture
def bedrock(fake_bedrock, core_pdf):
    """가짜 Bedrock: 쪽 묶음 읽기 · Excel 열 의미 · 제조사 찾기 · 표준 매핑에 각각 그럴듯한 답."""

    def reply(kw):
        first = kw["messages"][0]["content"][0]
        if "document" in first:  # 쪽 묶음 읽기 — 쪽마다 core_pdf 1쪽 표를 옮겨 적은 답
            table = fake_bedrock.rows_from_code(core_pdf, [1])["rows"]
            sent = fake_bedrock.pages(kw)
            return {"rows": [r | {"page": i + 1} for i in range(len(sent)) for r in table]}
        if "columns로" in first["text"]:  # Excel 열 의미
            return {"columns": COLUMNS}
        if "제조사 · 모델과 근거" in first["text"]:  # 제조사 · 모델 찾기 — 시험 문서에는 없음
            return {"found": False, "vendor": "", "model": "", "page": 1, "quote": ""}
        sent = json.loads(first["text"].split("<document>\n", 1)[1].split("\n</document>", 1)[0])

        def pick(row: dict) -> str:
            pid = PICK.get(row["name"], UNMAPPED)
            return pid if pid in {c["pointId"] for c in row["candidates"]} else UNMAPPED

        return {"choices": [{"row": r["row"], "pointId": pick(r)} for r in sent]}

    return fake_bedrock(reply)
