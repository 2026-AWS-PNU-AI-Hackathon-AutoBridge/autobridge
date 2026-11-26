"""DynamoDB 쓰기 — 칸 소유(docs/backend/data-model.md): 만들기만 조건부 PutItem, 그 뒤엔 자기 칸만 UpdateItem.

autobridge_job_points(PK jobId · SK pointId): AI는 만들기 · 매핑 칸(Point 모델의 모든 칸 + aiRead ·
codeRead · pageImageKey), Spring은 reviewStatus · reviewNote · editedChanges만 씁니다.
autobridge_jobs(PK jobId): Spring이 만들고(PutItem) reviewLeft · approved를 쓰며, AI는 진행 칸(`AI_JOB_FIELDS`)만
UpdateItem합니다. 상태 변경은 docs/backend/data-model.md의 전이표(`AI_TRANSITIONS`) 안에서 이전 상태를 조건으로 씁니다.
autobridge_traces(PK jobId · SK a{attempt}#{seq} (seq 4자리)): Runtime 훅만 씀 — 줄마다 처음 만들 때만 PutItem.
"""

from __future__ import annotations

import time
from collections.abc import Collection, Iterable, Mapping
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from botocore.exceptions import ClientError

from autobridge_ai.contracts.message_models import Point
from autobridge_ai.core.parse_pdf import RowCheck
from autobridge_ai.settings import Settings, get_settings
from autobridge_ai.store import resource
from autobridge_ai.store.codec import iso_ms, plain
from autobridge_ai.store.codec import to_ddb as _ddb
from autobridge_ai.store.s3 import page_key

JOB_POINTS_KEY = ("jobId", "pointId")  # 계약 dynamodb-tables.json의 PK · SK
FIRST_REVIEW_STATUS = "pending"  # 만들 때의 처음 값만 (그 뒤 reviewStatus는 Spring 칸)
JOB_KEY = "jobId"
TRACES_KEY = ("jobId", "sk")
TRACE_TTL_S = 7 * 24 * 3600  # autobridge_traces TTL 7일
JOB_LOGS_KEY = ("jobId", "seq")
LOG_TTL_S = 7 * 24 * 3600  # autobridge_job_logs TTL 7일 (ttl 칸)
_CCF = "ConditionalCheckFailedException"
# AI가 쓰는 autobridge_jobs 칸 — status는 update_job(status=)으로만 (Spring 칸 reviewLeft · 요청 칸은 쓰지 않음)
AI_JOB_FIELDS = frozenset(
    {"step", "progress", "tokens", "costUsd", "repair", "conflicts", "result", "error"}
    | {"draftKey", "updatedAt", "elapsedS"}
)
# docs/backend/data-model.md 전이표에서 AI가 바꾸는 전이만 (approved는 Spring)
AI_TRANSITIONS = frozenset(
    {
        ("queued", "running"),
        ("running", "repairing"),
        ("running", "review"),
        ("running", "done"),
        ("repairing", "running"),
        ("repairing", "needs_human"),
        ("queued", "failed"),
        ("running", "failed"),
    }
)


def dynamodb_resource(settings: Settings | None = None):
    return resource("dynamodb", settings)


def job_points_table(settings: Settings | None = None):
    s = settings or get_settings()
    return dynamodb_resource(s).Table(s.table("job_points"))


def jobs_table(settings: Settings | None = None):
    s = settings or get_settings()
    return dynamodb_resource(s).Table(s.table("jobs"))


def traces_table(settings: Settings | None = None):
    s = settings or get_settings()
    return dynamodb_resource(s).Table(s.table("traces"))


def job_logs_table(settings: Settings | None = None):
    s = settings or get_settings()
    return dynamodb_resource(s).Table(s.table("job_logs"))


def get_job(job_id: str, *, table=None) -> dict[str, Any] | None:
    item = (table or jobs_table()).get_item(Key={JOB_KEY: job_id}, ConsistentRead=True).get("Item")
    return plain(item) if item is not None else None


def update_job(
    job_id: str,
    attrs: Mapping[str, Any],
    *,
    status: tuple[str | Collection[str], str] | None = None,
    table=None,
) -> None:
    """AI 칸만 UpdateItem. 항목이 없으면 만들지 않습니다(attribute_exists).

    status=(이전, 다음)이면 이전 상태 조건으로 상태를 바꾸고(전이표 밖이면 ValueError),
    없으면 단계 기록 조건 `#status <> :failed`로 씁니다 (docs/ai/architecture.md 4절).
    조건이 맞지 않으면 ConditionalCheckFailedException(ClientError)이 그대로 올라갑니다.
    """
    if bad := set(attrs) - AI_JOB_FIELDS:
        raise ValueError(f"AI 칸이 아닙니다: {sorted(bad)}")
    values = dict(attrs)
    cond, cvals = "#status <> :failed", {":failed": "failed"}
    if status is not None:
        before, after = status
        before = {before} if isinstance(before, str) else set(before)
        if illegal := sorted(b for b in before if (b, after) not in AI_TRANSITIONS):
            raise ValueError(f"상태 전이표 밖입니다: {illegal} → {after}")
        values["status"] = after
        cvals = {f":s{i}": b for i, b in enumerate(sorted(before))}
        cond = f"#status IN ({', '.join(cvals)})"
    names = {f"#a{i}": k for i, k in enumerate(values)}
    (table or jobs_table()).update_item(
        Key={JOB_KEY: job_id},
        UpdateExpression="SET " + ", ".join(f"{ph} = :{ph[1:]}" for ph in names),
        ConditionExpression=f"attribute_exists({JOB_KEY}) AND {cond}",
        ExpressionAttributeNames={**names, "#status": "status"},
        ExpressionAttributeValues=_ddb(
            {**{f":{ph[1:]}": values[k] for ph, k in names.items()}, **cvals}
        ),
    )


def raise_job_progress(job_id: str, done: int, total: int, *, table=None) -> bool:
    """progress를 올리기만 합니다. done이 지금 값보다 클 때만 쓰는 조건부 UpdateItem이라, 동시에 도는
    ParsePages 호출 중 늦게 도착한 작은 값이 진행률을 되돌리지 못합니다. 쓰지 않았으면 False."""
    try:
        (table or jobs_table()).update_item(
            Key={JOB_KEY: job_id},
            UpdateExpression="SET #p = :p",
            ConditionExpression=f"attribute_exists({JOB_KEY}) AND #status <> :failed"
            " AND (attribute_not_exists(#p) OR #p.#d < :d)",
            ExpressionAttributeNames={"#p": "progress", "#d": "done", "#status": "status"},
            ExpressionAttributeValues={
                ":p": {"done": done, "total": total},
                ":d": done,
                ":failed": "failed",
            },
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        return False
    return True


def add_job_tokens(
    job_id: str, input_tokens: int, output_tokens: int, *, cost_usd: float = 0.0, table=None
) -> None:
    """Job.tokens {input, output} · costUsd에 더한다 — 덧셈을 식 안에서 하므로 동시에 불러도 잃지 않는다.
    tokens는 inspect가 0으로 만들어 둔다 (없거나 작업이 failed면 조건 실패)."""
    (table or jobs_table()).update_item(
        Key={JOB_KEY: job_id},
        UpdateExpression=(
            "SET #t.#i = #t.#i + :i, #t.#o = #t.#o + :o, #c = if_not_exists(#c, :zero) + :c"
        ),
        ConditionExpression="attribute_exists(#t) AND #status <> :failed",
        ExpressionAttributeNames={
            "#t": "tokens",
            "#i": "input",
            "#o": "output",
            "#c": "costUsd",
            "#status": "status",
        },
        ExpressionAttributeValues={
            ":i": input_tokens,
            ":o": output_tokens,
            ":c": Decimal(str(round(cost_usd, 6))),
            ":zero": 0,
            ":failed": "failed",
        },
    )


def add_job_log(job_id: str, step: str, level: str, message: str, *, table=None) -> str:
    """autobridge_job_logs에 한 줄 추가 (ts · step · level · message, ttl 7일). seq는 마지막 줄 + 1이고
    attribute_not_exists 조건으로 써서, 동시에 같은 seq를 고른 호출은 다음 번호로 다시 씁니다."""
    table = table or job_logs_table()
    for _ in range(20):
        last = table.query(
            KeyConditionExpression="jobId = :j",
            ExpressionAttributeValues={":j": job_id},
            ScanIndexForward=False,
            Limit=1,
            ConsistentRead=True,
        )["Items"]
        seq = f"{int(last[0]['seq']) + 1 if last else 1:04d}"
        item = {"jobId": job_id, "seq": seq, "ts": iso_ms(datetime.now(UTC)), "step": step}
        item |= {"level": level, "message": message, "ttl": int(time.time()) + LOG_TTL_S}
        try:
            table.put_item(Item=item, ConditionExpression="attribute_not_exists(seq)")
            return seq
        except ClientError as exc:
            if exc.response["Error"]["Code"] != _CCF:
                raise
    raise RuntimeError(f"{job_id} 기록 번호가 계속 겹칩니다")


def put_traces(
    job_id: str,
    attempt: int,
    spans: Iterable[Mapping[str, Any]],
    extra: Mapping[str, Any],
    *,
    run_ms: int | None = None,
    table=None,
) -> int:
    """수리 1회의 Span을 `a{attempt}#{seq:04d}`로 쓴다 — Runtime 훅이 한 줄씩 부른다.

    run_ms(실행 시작 시각)가 없으면 처음 만들 때만 쓴다(attribute_not_exists). 있으면 더 늦게 시작한 실행이
    앞 실행의 줄을 덮어쓰고, 앞 실행은 뒤 실행이 쓴 줄에서 조건에 걸린다 — 같은 수리를 다시 불러도 실패하지 않고
    마지막 실행의 기록이 남는다."""
    table = table or traces_table()
    ttl = int(time.time()) + TRACE_TTL_S
    cond: dict[str, Any] = {"ConditionExpression": "attribute_not_exists(sk)"}
    if run_ms is not None:
        cond = {
            "ConditionExpression": "attribute_not_exists(sk) OR runMs < :run",
            "ExpressionAttributeValues": {":run": run_ms},
        }
    n = 0
    for n, span in enumerate(spans, start=1):
        seq = int(span.get("seq", n))
        item = {**extra, **span, "seq": seq, "attempt": attempt, "ttl": ttl}
        if run_ms is not None:
            item["runMs"] = run_ms
        table.put_item(
            Item=_ddb({TRACES_KEY[0]: job_id, TRACES_KEY[1]: f"a{attempt}#{seq:04d}", **item}),
            **cond,
        )
    return n


def job_point_attrs(
    point: Point,
    read: RowCheck | None = None,
    doc_key: str | None = None,
    sheets: Mapping[int, str] | None = None,
) -> dict[str, Any]:
    """AI 칸: Point 모델의 모든 칸(camelCase) + 두 번 읽기(codeRead · aiRead) · 근거 쪽 이미지 키(PDF) ·
    근거 시트 이름(Excel — evidence.page는 시트 번호, row는 Excel 줄 번호, 쪽 그림은 없음)."""
    attrs = point.model_dump(by_alias=True, mode="json")
    if read is not None:
        attrs["codeRead"] = read.code_read and read.code_read.model_dump(by_alias=True)
        attrs["aiRead"] = read.ai_read and read.ai_read.model_dump(by_alias=True)
    if doc_key is not None:
        attrs["pageImageKey"] = page_key(doc_key, point.evidence.page, "png")
    if sheets and (sheet := sheets.get(point.evidence.page)):
        attrs["sheet"] = sheet
    del attrs["pointId"]
    return _ddb(attrs)


def put_job_points(
    job_id: str,
    points: Iterable[Point],
    *,
    reads: Mapping[str, RowCheck] | None = None,
    doc_key: str | None = None,
    sheets: Mapping[int, str] | None = None,
    table=None,
) -> int:
    """포인트마다 처음이면 attribute_not_exists 조건 PutItem, 있으면 AI 칸만 UpdateItem. 쓴 줄 수."""
    table = table or job_points_table()
    reads = reads or {}
    written = 0
    for p in points:
        key = dict(zip(JOB_POINTS_KEY, (job_id, p.point_id), strict=True))
        attrs = job_point_attrs(p, reads.get(p.point_id), doc_key, sheets)
        try:
            table.put_item(
                Item={**key, **attrs, "reviewStatus": FIRST_REVIEW_STATUS},
                ConditionExpression="attribute_not_exists(pointId)",
            )
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
            names = {f"#a{i}": k for i, k in enumerate(attrs)}
            table.update_item(
                Key=key,
                UpdateExpression="SET " + ", ".join(f"{ph} = :{ph[1:]}" for ph in names),
                ExpressionAttributeNames=names,
                ExpressionAttributeValues={f":{ph[1:]}": attrs[k] for ph, k in names.items()},
            )
        written += 1
    return written
