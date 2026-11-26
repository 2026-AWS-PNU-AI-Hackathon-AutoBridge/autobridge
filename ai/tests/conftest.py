import json
import os
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from tests.support import EnvSettings, ddb_resource

ROOT = Path(__file__).resolve().parents[1]
INTEGRATION = Path(__file__).resolve().parent / "integration"


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    """tests/integration/ 아래 시험(실제 Modbus TCP 가상 미터 · 소켓 서버)은 모두 integration 표시를 단다."""
    for item in items:
        if item.path.is_relative_to(INTEGRATION):
            item.add_marker(pytest.mark.integration)


@pytest.fixture(scope="session")
def contracts_dir() -> Path:
    """계약 폴더. CONTRACTS_DIR(레포 루트 기준 상대 경로 가능), 기본 ../docs/contracts."""
    path = ROOT / os.environ.get("CONTRACTS_DIR", "../docs/contracts")
    if not (path / "examples.json").is_file():
        pytest.fail(f"계약 폴더가 없습니다: {path} — CONTRACTS_DIR를 지정하세요")
    return path


@pytest.fixture(scope="session")
def load_contract(contracts_dir: Path):
    def load(name: str) -> dict:
        return json.loads((contracts_dir / name).read_text(encoding="utf-8"))

    return load


# autobridge_jobs에서 AI가 쓰는 칸 — 공개 Job의 같은 이름 속성으로 검사 (data-model 칸 소유: 그 밖의 진행 칸)
AI_JOB_ATTRS = {"status", "step", "progress", "tokens", "costUsd", "repair", "conflicts", "result", "error", "updatedAt", "elapsedS"}  # fmt: skip
JOB_TABLE_ONLY = {"draftKey"}  # 표 전용 (Job 응답에 없음) — repair 안의 history도 표 전용
LOG_KEYS = {"jobId", "seq", "ttl"}  # job_logs 키 · ttl (Job.logs 줄에 없음)


def _openapi_nullable(node: Any) -> Any:
    if isinstance(node, dict):
        out = {k: _openapi_nullable(v) for k, v in node.items() if k != "nullable"}
        return {"anyOf": [out, {"type": "null"}]} if node.get("nullable") else out
    return [_openapi_nullable(v) for v in node] if isinstance(node, list) else node


def _assert_utc(value: str) -> None:
    from datetime import datetime

    assert datetime.fromisoformat(value).utcoffset().total_seconds() == 0, value


@pytest.fixture(scope="session")
def job_contract(load_contract):
    """저장된 autobridge_jobs · job_logs 항목(역직렬화한 값)을 공개 Job 스키마로 검사하는 함수 묶음."""
    from types import SimpleNamespace

    import jsonschema

    job = _openapi_nullable(load_contract("openapi.public.json")["components"]["schemas"]["Job"])
    props = job["properties"]

    def check_job(item: dict, spring: dict, expect: set[str]) -> None:
        """spring = Spring이 만든 항목(허용 · 값 그대로, status · draftKey는 AI가 바꿈), expect = 이 경로에서
        AI가 꼭 쓰는 칸. 그 밖의 칸이 있으면 실패."""
        ai = set(item) - set(spring)
        assert not ai - AI_JOB_ATTRS - JOB_TABLE_ONLY, (
            f"예상 밖 칸 {ai - AI_JOB_ATTRS - JOB_TABLE_ONLY}"
        )
        assert expect <= set(item), f"없는 AI 칸 {expect - set(item)}"
        for k in set(spring) - {"status", "draftKey"}:
            assert item[k] == spring[k], f"Spring 칸 {k}이 바뀜"
        for k in (set(item) & AI_JOB_ATTRS) - {"repair"}:
            jsonschema.validate(item[k], props[k])
        if "repair" in item:
            repair = dict(item["repair"])
            history = repair.pop("history", [])
            jsonschema.validate(repair, props["repair"])
            assert set(repair) == set(props["repair"]["required"]) and isinstance(history, list)
        if "updatedAt" in item:
            _assert_utc(item["updatedAt"])

    def check_log(item: dict) -> None:
        line = {k: v for k, v in item.items() if k not in LOG_KEYS}
        schema = props["logs"]["items"]
        jsonschema.validate(line, schema)
        assert set(line) == set(schema["required"]), (
            f"예상 밖 칸 {set(line) - set(schema['required'])}"
        )
        _assert_utc(line["ts"])

    return SimpleNamespace(job=check_job, log=check_log)


@pytest.fixture(autouse=True)
def _fresh_clients():
    """시험마다 boto3 클라이언트 캐시를 비움 — 앞 시험의 moto · 자격 증명 · 주소가 새지 않게."""
    from autobridge_ai.store import clear_clients

    clear_clients()
    yield
    clear_clients()


@pytest.fixture(autouse=True)
def _local_env(monkeypatch: pytest.MonkeyPatch):
    """시험은 로컬 환경으로 돈다 (설정 기본값은 운영 — 운영 동작은 시험이 env를 바꿔 확인)."""
    monkeypatch.setenv("AUTOBRIDGE_ENV", "local")


@pytest.fixture
def clean_env(monkeypatch: pytest.MonkeyPatch) -> pytest.MonkeyPatch:
    """AUTOBRIDGE_* · AWS_REGION을 지우고 AUTOBRIDGE_ENV=local만 둔 환경 (개발자 셸 값이 시험에 새지 않게)."""
    for key in list(os.environ):
        if key.startswith("AUTOBRIDGE_") or key == "AWS_REGION":
            monkeypatch.delenv(key)
    monkeypatch.setenv("AUTOBRIDGE_ENV", "local")
    return monkeypatch


@pytest.fixture
def create_table():
    """moto 안에서 문자열 키 테이블 하나를 만듭니다 (PK, SK)."""
    import boto3

    def create(name: str, *keys: str) -> None:
        boto3.client("dynamodb").create_table(
            TableName=name,
            KeySchema=[
                {"AttributeName": k, "KeyType": t}
                for k, t in zip(keys, ("HASH", "RANGE")[: len(keys)], strict=True)
            ],
            AttributeDefinitions=[{"AttributeName": k, "AttributeType": "S"} for k in keys],
            BillingMode="PAY_PER_REQUEST",
        )

    return create


GIMAC_PROFILE = ROOT / "tests/fixtures/profile_gimac1000.json"


@pytest.fixture
def gimac_profile() -> dict:
    """GIMAC1000 40줄 ProfileDoc (camelCase JSON, 매 시험 새 사본 — 고쳐도 됨)."""
    return json.loads(GIMAC_PROFILE.read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def gimac_pages() -> dict[int, str]:
    """fixture 근거 줄을 쪽별로 모은 합성 쪽 글자 (CI용 — 실제 PDF는 레포 밖, AUTOBRIDGE_GIMAC_PDF)."""
    header = "REGISTER ADDRESS BYTE REGISTER NAME RANGE UNIT FORMAT 속성 SWAP 비고"
    pages: dict[int, list[str]] = {}
    for p in json.loads(GIMAC_PROFILE.read_text(encoding="utf-8"))["points"]:
        pages.setdefault(p["evidence"]["page"], [header]).append(p["evidence"]["text"])
    return {n: "\n".join(lines) for n, lines in pages.items()}


_EVIDENCE = re.compile(
    r"^(\d+) (\d+) (\d+) (.+?) (-?\d[\d,.]*[kMG]?(?:, -?\d[\d,.]*)* ~ .+?) (F / R|\S+) "
    r"(F\d{3}) (R/W|R|W) (O|X)(?: (.+))?$"
)

_ROW_FIELDS = (
    "register",
    "address",
    "byte",
    "name",
    "range",
    "unit",
    "format",
    "access",
    "swap",
    "note",
)


@pytest.fixture(scope="session")
def gimac_rows():
    """fixture 40줄의 근거 원문을 표 줄(TableRow)로 되돌린 것 — 표준화 입력 (값은 문서 글자 그대로)."""
    from autobridge_ai.core.parse_pdf import TableRow

    rows = []
    for p in json.loads(GIMAC_PROFILE.read_text(encoding="utf-8"))["points"]:
        ev = p["evidence"]
        m = _EVIDENCE.match(ev["text"])
        assert m, ev["text"]
        values = dict(zip(_ROW_FIELDS, m.groups(), strict=True))
        rows.append(TableRow(page=ev["page"], row=ev["row"], **values))
    return rows


# 운영 Agent · 경보 Lambda가 쓰는 테이블 (키는 docs/contracts/dynamodb-tables.json과 같음 — 계약 시험이 대조)
OPS_TABLES = {
    "telemetry": ("deviceId", "tsMs", {"deviceId": "S", "tsMs": "N"}),
    "devices": ("deviceId", None, {"deviceId": "S"}),
    "diagnoses": ("deviceId", "createdAt", {"deviceId": "S", "createdAt": "S"}),
    "control_requests": ("requestId", None, {"requestId": "S"}),
    "audit": ("requestId", "sk", {"requestId": "S", "sk": "S"}),
    "blocked": ("site", "requestedAt", {"site": "S", "requestedAt": "S"}),
    "notifications": ("site", "sk", {"site": "S", "sk": "S"}),
    "traces": ("jobId", "sk", {"jobId": "S", "sk": "S"}),
}


@pytest.fixture
def ops_store(clean_env):
    """moto DynamoDB · S3 위의 OpsStore (운영 Agent · 경보 Lambda 시험용)."""
    import boto3
    from moto import mock_aws

    from autobridge_ai.store.ops import OpsStore

    for key in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"):
        clean_env.setenv(key, "testing")
    with mock_aws():
        settings = EnvSettings()
        db = ddb_resource(region_name=settings.aws_region)
        for name, (pk, sk, types) in OPS_TABLES.items():
            keys = [(pk, "HASH")] + ([(sk, "RANGE")] if sk else [])
            db.create_table(
                TableName=settings.table(name),
                KeySchema=[{"AttributeName": a, "KeyType": k} for a, k in keys],
                AttributeDefinitions=[
                    {"AttributeName": a, "AttributeType": types[a]} for a, _ in keys
                ],
                BillingMode="PAY_PER_REQUEST",
            )
        s3 = boto3.client("s3", region_name=settings.aws_region)
        s3.create_bucket(
            Bucket=settings.bucket,
            CreateBucketConfiguration={"LocationConstraint": settings.aws_region},
        )
        yield OpsStore(settings, dynamodb=db, s3=s3)


class FakeInterpreter:
    """CodeInterpreter의 upload_file · execute_code · download_file만 흉내 냅니다."""

    def __init__(self, stdout="pf 0.96 -> 0.82", exit_code=0) -> None:
        self.stdout, self.exit_code, self.uploads, self.codes = stdout, exit_code, [], []

    def upload_file(self, path, content, description=""):
        self.uploads.append((path, content))

    def execute_code(self, code):
        self.codes.append(code)
        sc = {"stdout": self.stdout, "stderr": "", "exitCode": self.exit_code}
        return {"stream": [{"result": {"structuredContent": sc, "content": []}}]}

    def download_file(self, path):
        return b"\x89PNG"


def _write_point(base: dict, point_id: str, label: str, register: int, address: int) -> dict:
    import copy

    p = copy.deepcopy(base)
    p.update(pointId=point_id, labelKo=label, access="write", range=None)
    p["source"].update(fc=5, register=register, address=address, count=1, type="uint16")
    p["evidence"] = {"page": 1, "row": 16, "text": f"{register} {address} 2 {label} - - F001 W -"}
    return p


@pytest.fixture
def ops(ops_store, gimac_profile):
    """운영 Agent 시험 재료: 저장소 · 쓰기 포인트 3개를 더한 GIMAC 프로파일 · 최근 값 넣기 · 가짜 인터프리터."""
    from datetime import UTC, datetime
    from decimal import Decimal
    from types import SimpleNamespace

    device, now = "dev_01JD3S1A2B3C4D5E6F7G8H9J0K", datetime(2026, 11, 21, 5, 30, tzinfo=UTC)
    base = gimac_profile["points"][0]
    gimac_profile["points"] += [
        _write_point(base, "max_demand_w_reset", "MAX DEMAND W RESET", 1101, 1100),
        _write_point(base, "wh_reset", "Wh RESET", 1, 0),
        _write_point(base, "energy_clear", "누적 초기화", 1, 0),  # 이름을 바꾼 Wh RESET 코일
    ]

    def put_telemetry(pfs: list[float], alarms: dict | None = None) -> None:
        now_ms = int(now.timestamp() * 1000)
        for i, pf in enumerate(pfs):
            ops_store._table("telemetry").put_item(Item={
                "deviceId": device, "tsMs": now_ms - (len(pfs) - i) * 60_000,
                "ts": "2026-11-21T05:00:00Z", "volt": Decimal("220.9"), "curr": Decimal("10.0"),
                "powerKw": Decimal("3.5"), "energyKwh": Decimal("100"), "pf": Decimal(str(pf)),
                "freqHz": Decimal("60.0"), "status": "ok", "profileVersion": 1,
                "alarms": alarms or {"pf": True, "freq": False, "thd": False},
            })  # fmt: skip

    return SimpleNamespace(store=ops_store, profile=gimac_profile, device=device, now=now,
                           put_telemetry=put_telemetry, Interpreter=FakeInterpreter)  # fmt: skip


@pytest.fixture(scope="session")
def ops_tables() -> dict:
    return OPS_TABLES


# ai-api 시험 테이블 (키는 docs/contracts/dynamodb-tables.json과 같음 — 계약 시험이 대조). OPS_TABLES와 따로 둠
API_TABLES = {
    "jobs": ("jobId", None, {"jobId": "S"}),
    "job_points": ("jobId", "pointId", {"jobId": "S", "pointId": "S"}),
    "registry": ("profileId", "version", {"profileId": "S", "version": "N"}),
}


@pytest.fixture(scope="session")
def api_tables() -> dict:
    return API_TABLES


TOKEN = "test-token"
JOB_ID = "job_01JD3R0A2B3C4D5E6F7G8H9J0K"  # examples.json I4 요청의 jobId
DOC_KEY = "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X"


@pytest.fixture
def api_env(clean_env: pytest.MonkeyPatch) -> Iterator[pytest.MonkeyPatch]:
    """ai-api 시험 환경 — 내부 토큰 · 가짜 AWS 자격 증명 (settings 캐시를 비움)."""
    from autobridge_ai.settings import get_settings

    for key, value in {
        "AUTOBRIDGE_INTERNAL_TOKEN": TOKEN,
        "AUTOBRIDGE_BUCKET": "autobridge-test",
        "AWS_REGION": "ap-northeast-2",
        "AWS_ACCESS_KEY_ID": "testing",
        "AWS_SECRET_ACCESS_KEY": "testing",
    }.items():
        clean_env.setenv(key, value)
    clean_env.delenv("AWS_PROFILE", raising=False)
    get_settings.cache_clear()
    yield clean_env
    get_settings.cache_clear()


@pytest.fixture
def review_job(api_env, gimac_profile, gimac_pages):
    """moto (dynamodb, s3) — API_TABLES대로 만든 jobs · job_points · registry, review 상태 GIMAC 작업."""
    import boto3
    from moto import mock_aws

    with mock_aws():
        ddb = ddb_resource(region_name="ap-northeast-2")
        for name, (pk, sk, types) in API_TABLES.items():
            keys = [(pk, "HASH")] + ([(sk, "RANGE")] if sk else [])
            ddb.create_table(
                TableName=f"autobridge_{name}",
                KeySchema=[{"AttributeName": k, "KeyType": r} for k, r in keys],
                AttributeDefinitions=[
                    {"AttributeName": k, "AttributeType": types[k]} for k, _ in keys
                ],
                BillingMode="PAY_PER_REQUEST",
            )
        s3 = boto3.client("s3", region_name="ap-northeast-2")
        s3.create_bucket(Bucket="autobridge-test", CreateBucketConfiguration={"LocationConstraint": "ap-northeast-2"})  # fmt: skip
        draft_key = f"jobs/{JOB_ID}/profile.draft.json"
        s3.put_object(Bucket="autobridge-test", Key=draft_key, Body=json.dumps(gimac_profile))
        for page, text in gimac_pages.items():
            s3.put_object(Bucket="autobridge-test", Key=f"pages/{DOC_KEY}/p{page}.txt", Body=text)
        ddb.Table("autobridge_jobs").put_item(Item={"jobId": JOB_ID, "status": "review", "draftKey": draft_key,
                                                    "doc": {"docKey": DOC_KEY}})  # fmt: skip
        points = ddb.Table("autobridge_job_points")
        for p in gimac_profile["points"]:
            points.put_item(Item={"jobId": JOB_ID, "pointId": p["pointId"], "confidence": p["confidence"],
                                  "reviewStatus": "ok"})  # fmt: skip
        yield ddb, s3


@pytest.fixture
def core_profile(gimac_profile) -> dict:
    """GIMAC fixture에서 핵심 값 4개만 남긴 ProfileDoc (가상 시험이 빠름)."""
    from autobridge_ai.twin.run_twin_test import CORE_POINTS

    gimac_profile["points"] = [p for p in gimac_profile["points"] if p["pointId"] in CORE_POINTS]
    return gimac_profile


@pytest.fixture
def fast_twin(monkeypatch: pytest.MonkeyPatch) -> None:
    """측정 · 정기 시험의 가상 시험을 시나리오 3종(정상 · 전압 변동 · 오래된 미터) × 1라운드로 줄입니다."""
    from functools import partial

    from autobridge_ai.twin import run_twin_test as rt
    from autobridge_ai.twin.scenarios import SCENARIOS

    fast = partial(rt.run_twin_test, scenarios=SCENARIOS[:3], rounds=1)
    for module in ("faults", "regression"):
        monkeypatch.setattr(f"autobridge_ai.twin.{module}.run_twin_test", fast)
    monkeypatch.setattr("autobridge_ai.evaluation.measure.run_twin_test", fast)


@pytest.fixture
def repair_pages(gimac_pages) -> dict[int, str]:
    """수리 시험용 쪽 글자 — fixture 근거 줄 + 6쪽의 SWAP 설정 행 · 각주 (매뉴얼 6쪽 그대로)."""
    swap = "41022 1021 2 Ethernet Module Swap 여부 0x0000 : On, 0x5555 : off - F038 R 0x0000"
    return gimac_pages | {6: f"{gimac_pages[6]}\n{swap}\n*40000번지는 SWAP 적용치 않음"}


@pytest.fixture
def aws(clean_env):
    """moto S3 버킷 · autobridge_traces 테이블 (AWS 없이). (s3, dynamodb) 클라이언트를 줌."""
    import boto3
    from moto import mock_aws

    from autobridge_ai.settings import get_settings

    clean_env.setenv("AWS_ACCESS_KEY_ID", "testing")
    clean_env.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    get_settings.cache_clear()
    region = {"region_name": "ap-northeast-2"}
    with mock_aws():
        s3, db = boto3.client("s3", **region), boto3.client("dynamodb", **region)
        location = {"LocationConstraint": "ap-northeast-2"}
        s3.create_bucket(Bucket=get_settings().bucket, CreateBucketConfiguration=location)
        keys = [("jobId", "HASH"), ("sk", "RANGE")]
        db.create_table(
            TableName="autobridge_traces",
            KeySchema=[{"AttributeName": k, "KeyType": t} for k, t in keys],
            AttributeDefinitions=[{"AttributeName": k, "AttributeType": "S"} for k, _ in keys],
            BillingMode="PAY_PER_REQUEST",
        )
        yield s3, db
    get_settings.cache_clear()
