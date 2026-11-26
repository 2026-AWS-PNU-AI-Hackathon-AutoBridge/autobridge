"""운영 Agent · 경보 Lambda의 저장소 (docs/ai/features/ops-agent.md 3 · 5절).

AI가 만드는 항목만 씁니다: 처음 만들 때 attribute_not_exists 조건 PutItem, 그 뒤 고치지 않습니다
(상태 변경은 Spring). 읽기는 telemetry · devices · S3 프로파일 · 쪽 글자뿐입니다.
"""

from __future__ import annotations

import json
import os
import time
from datetime import datetime, timedelta

from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from autobridge_ai.settings import Settings, get_settings
from autobridge_ai.store import client, resource
from autobridge_ai.store.codec import iso_us, plain
from autobridge_ai.store.s3 import profile_key

DAY_S = 86400
TTL_S = {
    "diagnoses": 7 * DAY_S,
    "blocked": 7 * DAY_S,
    "notifications": 7 * DAY_S,
    "traces": 7 * DAY_S,
}
MAX_KEY_TRIES = 1000
KEYS = {  # 조건에 쓰는 정렬 키(없으면 파티션 키)
    "diagnoses": "createdAt",
    "control_requests": "requestId",
    "audit": "sk",
    "blocked": "requestedAt",
    "notifications": "sk",
    "traces": "sk",
}


_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def ulid(ms: int | None = None, rand: bytes | None = None) -> str:
    """ULID 26자 (48비트 밀리초 시각 + 80비트, Crockford base32). rand를 주면 그 앞 10바이트로 정해짐."""
    ms = int(time.time() * 1000) if ms is None else ms
    n = ms << 80 | int.from_bytes((os.urandom(10) if rand is None else rand)[:10], "big")
    return "".join(_CROCKFORD[n >> 5 * i & 31] for i in reversed(range(26)))


def span(seq: int, tool: str, kind: str, summary: str, result: str | None) -> dict:
    """autobridge_traces 한 줄의 칸 — 계약 Span 칸(kind: ai · tool · test) + failure · evidence · patch · retest."""
    return {
        "seq": seq,
        "tool": tool,
        "kind": kind,
        "startMs": 0,
        "durMs": 0,
        "tokens": 0,
        "summary": summary,
        "result": result,
        "failure": None,
        "evidence": None,
        "patch": None,
        "retest": None,
    }


class DuplicateError(Exception):
    """같은 키의 항목이 이미 있음 (조건 PutItem 실패). failed = 트랜잭션에서 걸린 항목 번호."""

    def __init__(self, message: str, failed: tuple[int, ...] = (0,)) -> None:
        super().__init__(message)
        self.failed = failed


class OpsStore:
    def __init__(self, settings: Settings | None = None, *, dynamodb=None, s3=None) -> None:
        s = self.settings = settings or get_settings()
        self.db = dynamodb or resource("dynamodb", s)
        self.s3 = s3 or client("s3", s)

    def _table(self, name: str):
        return self.db.Table(self.settings.table(name))

    def create(self, name: str, item: dict, *, now_s: int | None = None) -> dict:
        """새 항목 1건 (덮지 않음). TTL이 있는 표는 now_s + 보관 기간을 ttl로 붙입니다."""
        if name in TTL_S and now_s is not None:
            item = item | {"ttl": now_s + TTL_S[name]}
        try:
            self._table(name).put_item(
                Item=item, ConditionExpression=f"attribute_not_exists({KEYS[name]})"
            )
        except ClientError as e:
            if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
                raise DuplicateError(f"{name}: 이미 있음") from e
            raise
        return item

    def get(self, name: str, key: dict) -> dict | None:
        """키로 1건 읽기 (강한 일관성 — 방금 다른 호출이 만든 항목도 보임)."""
        item = self._table(name).get_item(Key=key, ConsistentRead=True).get("Item")
        return plain(item) if item else None

    def create_all(self, items: list[tuple[str, dict]], *, now_s: int | None = None) -> None:
        """여러 표의 새 항목을 한 트랜잭션으로 (모두 attribute_not_exists). 하나라도 있으면 모두 안 쓰고
        DuplicateError — 같은 경보의 알림 · 처리 기록처럼 '처음 한 번'을 원자적으로 정할 때 씀."""
        puts = []
        for name, item in items:
            if name in TTL_S and now_s is not None:
                item = item | {"ttl": now_s + TTL_S[name]}
            puts.append(
                {
                    "Put": {
                        "TableName": self.settings.table(name),
                        "ConditionExpression": f"attribute_not_exists({KEYS[name]})",
                        "Item": item,
                    }
                }
            )
        try:  # resource의 client는 파이썬 값을 DynamoDB 형식으로 바꿔 보냄 (put_item과 같음)
            self.db.meta.client.transact_write_items(TransactItems=puts)
        except ClientError as e:
            reasons = [r.get("Code") for r in e.response.get("CancellationReasons", [])]
            failed = tuple(i for i, r in enumerate(reasons) if r == "ConditionalCheckFailed")
            if failed:
                raise DuplicateError(f"{[n for n, _ in items]}: 이미 있음", failed) from e
            raise

    def create_at(
        self, name: str, item: dict, field: str, at: datetime, *, now_s=None, note=None
    ) -> dict:
        """시각 키(field)를 at의 마이크로초 ISO로 채워 만들기. 같은 키가 이미 있으면 1µs씩 뒤로 옮겨
        다시 씀 — 같은 초의 별개 항목이 모두 남고 시간순(글자순)은 그대로.

        note=(표, 항목)이면 그 기록을 같은 트랜잭션으로 쓰고 summary에 고른 키를 남김(경보의 진단 키를
        재시도에서 다시 찾음). 기록이 이미 있으면 DuplicateError(failed=(1,))."""
        for i in range(MAX_KEY_TRIES):
            row = item | {field: iso_us(at + timedelta(microseconds=i))}
            try:
                if note is None:
                    return self.create(name, row, now_s=now_s)
                self.create_all(
                    [(name, row), (note[0], note[1] | {"summary": row[field]})], now_s=now_s
                )
                return row
            except DuplicateError as e:
                if 1 in e.failed:
                    raise
        raise DuplicateError(f"{name}: 빈 시각 키를 찾지 못함")

    def between(self, name: str, pk: tuple[str, str], sk: str, lo: str, hi: str) -> list[dict]:
        """파티션 pk의 정렬 키 sk가 lo~hi(포함)인 항목 (강한 일관성)."""
        cond = Key(pk[0]).eq(pk[1]) & Key(sk).between(lo, hi)
        items = self._table(name).query(KeyConditionExpression=cond, ConsistentRead=True)["Items"]
        return [plain(i) for i in items]

    def telemetry(self, device_id: str, since_ms: int, limit: int) -> list[dict]:
        """since_ms 뒤의 Telemetry (오래된 순, 최근 limit건)."""
        kw = {
            "KeyConditionExpression": Key("deviceId").eq(device_id) & Key("tsMs").gte(since_ms),
            "ScanIndexForward": False,
            "Limit": limit,
        }
        items = self._table("telemetry").query(**kw)["Items"]
        return [plain(i) for i in reversed(items)]

    def device(self, device_id: str) -> dict | None:
        item = self._table("devices").get_item(Key={"deviceId": device_id}).get("Item")
        return plain(item) if item else None

    def profile(self, profile_id: str, version: int) -> dict:
        key = profile_key(profile_id, version)
        body = self.s3.get_object(Bucket=self.settings.bucket, Key=key)["Body"].read()
        return json.loads(body)

    def source_doc_key(self, device_id: str | None) -> str | None:
        """설비의 확정 프로파일을 만든 연동 작업(profile.json 메타데이터 job-id)의 매뉴얼 docKey. 고장 시험 ·
        설비 대화처럼 작업에 doc가 없을 때 쪽 글자를 읽으려고 씁니다. 못 찾으면 None (쪽 글자 없이)."""
        try:
            device = self.device(device_id) if device_id else None
            if not device or not device.get("profileId"):
                return None
            key = profile_key(device["profileId"], device["profileVersion"])
            job_id = self.s3.head_object(Bucket=self.settings.bucket, Key=key)["Metadata"].get(
                "job-id"
            )
            job = (
                self._table("jobs").get_item(Key={"jobId": job_id}).get("Item") if job_id else None
            )
        except (ClientError, KeyError, TypeError, ValueError):
            return None
        return ((job or {}).get("doc") or {}).get("docKey")

    def page_text(self, doc_key: str, page: int) -> str | None:
        key = f"pages/{doc_key}/p{page}.txt"
        try:
            body = self.s3.get_object(Bucket=self.settings.bucket, Key=key)["Body"].read()
        except ClientError:
            return None
        return body.decode("utf-8")

    def put_chart(self, key: str, png: bytes) -> str:
        self.s3.put_object(Bucket=self.settings.bucket, Key=key, Body=png, ContentType="image/png")
        return key
