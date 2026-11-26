"""시험 공용 도움 — 여러 시험 폴더가 함께 쓰는 작은 타입 · 함수 (fixture는 conftest.py)."""

from __future__ import annotations

from typing import Any

import boto3
from pydantic_settings import SettingsConfigDict

from autobridge_ai.core.addressing import AddressPlan, Resolved
from autobridge_ai.core.parse_pdf import TableRow
from autobridge_ai.settings import Settings


class EnvSettings(Settings):
    """환경 변수만 읽는 Settings. 작업 폴더의 .env는 읽지 않아 개발자 PC 설정에 시험이 흔들리지 않는다."""

    model_config = SettingsConfigDict(env_file=None)


def ddb_resource(**kw: Any) -> Any:
    """boto3 DynamoDB 리소스. boto3 타입 정보가 리소스 메서드(Table · create_table)를 몰라 Any로 돌려준다."""
    return boto3.resource("dynamodb", **kw)


def resolved(plan: AddressPlan, row: TableRow) -> Resolved:
    """plan.resolve가 주소를 정했으면 그 결과. 못 정해 이유 글자를 돌려주면 시험이 실패한다."""
    got = plan.resolve(row)
    assert isinstance(got, Resolved), got
    return got
