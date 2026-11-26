"""프로파일 등록부 — I4 확정 (흐름 · 오류 · 쓰는 곳은 docs/ai/api.md I4)."""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from typing import Any

from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError
from pydantic import ValidationError

from autobridge_ai.api.services import ApiError
from autobridge_ai.contracts.internal_models import FinalizeRequest, FinalizeResult
from autobridge_ai.contracts.message_models import Point, ProfileDoc
from autobridge_ai.core.names import same_device
from autobridge_ai.core.validate import Issue, errors, validate_profile
from autobridge_ai.settings import Settings, get_settings
from autobridge_ai.store import resource
from autobridge_ai.store.codec import iso_ms, plain
from autobridge_ai.store.s3 import page_key, profile_key, s3_client

# 사람 수정(editedChanges)이 바꿀 수 있는 Point 칸. 제어 허용 목록 · 차단 판단에 쓰는 칸(access · source.fc ·
# 이름 · 근거)은 검토 화면에서 바꾸지 못한다 — 바뀌면 게이트웨이가 쓰기를 허용하는 칸이 사람 편집으로 바뀐다
EDITABLE: dict[str, frozenset[str] | None] = {
    "unit": None,
    "kind": None,
    "range": None,
    "requires": None,
    "bacnet": None,
    "transform": frozenset({"expr", "inputs"}),
    "source": frozenset({"type", "wordOrder", "address", "register", "count"}),
}
# 쓰기 포인트(access=write)는 칸 위치도 못 바꿈 — 허용 목록이 (address, register)로 명령을 맞춤
WRITE_LOCKED = {"source": frozenset({"address", "register", "count"})}
ReadBlocks = Callable[[list[Point]], list[list[int]]]
Check = Callable[[ProfileDoc, Mapping[int, str] | None], list[Issue]]


def _merge(base: dict, changes: dict) -> None:
    for name, value in changes.items():
        if isinstance(value, dict) and isinstance(base.get(name), dict):
            _merge(base[name], value)
        else:
            base[name] = value


# 화면 B2의 사람 수정 칸(계약 ReviewChanges: unit · scale · wordOrder · choice, null = 그대로)
REVIEW_KEYS = frozenset({"unit", "scale", "wordOrder", "choice"})
_SCALED = re.compile(r"(.+?)\s*\*\s*([-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)")


def _with_scale(expr: str, scale: float) -> str:
    """변환식 끝의 배율(`… * 0.001`)을 새 배율로 바꿈. 배율이 없으면 붙이고, 1이면 뺌."""
    m = _SCALED.fullmatch(expr.strip())
    base = m.group(1).strip() if m else expr.strip()
    return base if scale == 1 else f"{base} * {scale:g}"


def review_changes(point: dict, changes: dict) -> dict:
    """ReviewChanges → Point 칸 일부: unit → unit, wordOrder → source.wordOrder, scale → transform.expr 끝 배율.
    choice(되묻기 선택지 값)는 프로파일 칸이 아니라 무시합니다(검토 메모 · 기록에만 남음)."""
    out: dict[str, Any] = {}
    if changes.get("unit") is not None:
        out["unit"] = changes["unit"]
    if changes.get("wordOrder") is not None:
        out["source"] = {"wordOrder": changes["wordOrder"]}
    if changes.get("scale") is not None:
        expr = (point.get("transform") or {}).get("expr") or "raw"
        out["transform"] = {"expr": _with_scale(expr, float(changes["scale"]))}
    return out


def locked_fields(point: dict, changes: dict) -> list[str]:
    """사람 수정으로 바꿀 수 없는 칸 경로 (EDITABLE · WRITE_LOCKED 밖)."""
    write = point.get("access") == "write"
    bad = []
    for name, value in changes.items():
        if name not in EDITABLE:
            bad.append(name)
            continue
        inner = EDITABLE[name]
        if inner is None:
            continue
        if not isinstance(value, dict):
            bad.append(name)
            continue
        locked = WRITE_LOCKED.get(name, frozenset()) if write else frozenset()
        bad += [f"{name}.{k}" for k in value if k not in inner or k in locked]
    return bad


def apply_edits(draft: dict, rows: list[dict]) -> tuple[dict, bool]:
    """reviewStatus=edited 줄의 editedChanges를 초안 포인트에 덮어씀. editedChanges는 Point 칸 일부(camelCase,
    EDITABLE 안) 또는 화면 B2의 ReviewChanges(unit · scale · wordOrder · choice — review_changes로 바꿈)."""
    edits = {r["pointId"]: r["editedChanges"] for r in rows if r.get("reviewStatus") == "edited"}
    doc = json.loads(json.dumps(draft))
    for point in doc["points"]:
        changes = edits.get(point["pointId"])
        if not changes:
            continue
        if set(changes) <= REVIEW_KEYS and set(changes) & (REVIEW_KEYS - {"unit"}):
            changes = review_changes(point, plain(changes))
            if not changes:
                continue
        if unknown := locked_fields(point, changes):
            where = f"{point['pointId']}: {sorted(unknown)}"
            raise ApiError(
                400, "VALIDATION_FAILED", "사람 수정에 고칠 수 없는 칸이 있습니다.", where
            )
        _merge(point, changes)
    return doc, any(edits.values())


def _rule_check(doc: ProfileDoc, pages: Mapping[int, str] | None) -> list[Issue]:
    issues = validate_profile(doc, pages)
    # 쪽 글자가 없는 문서(Excel · BACnet 목록)는 근거를 파이프라인 validate에서 이미 확인함
    return [i for i in issues if pages is not None or i.code != "EVIDENCE"]


class RegistryFinalizer:
    def __init__(
        self,
        settings: Settings | None = None,
        *,
        dynamodb=None,
        s3=None,
        read_blocks: ReadBlocks | None = None,
        check: Check = _rule_check,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        s = self.settings = settings or get_settings()
        ddb = dynamodb or resource("dynamodb", s)
        self.jobs, self.points = ddb.Table(s.table("jobs")), ddb.Table(s.table("job_points"))
        self.registry = ddb.Table(s.table("registry"))
        self.s3, self.bucket = s3 or s3_client(s), s.bucket
        self.read_blocks, self.check, self.now = read_blocks, check, now

    def finalize(self, req: FinalizeRequest) -> FinalizeResult:
        job = self._job(req.job_id)
        rows = self._rows(req.job_id)
        if left := [r["pointId"] for r in rows if _pending(r)]:
            raise ApiError(409, "REVIEW_NOT_DONE", "확인 필요가 남았습니다.", ", ".join(left))
        merged, edited = apply_edits(json.loads(self._get(job["draftKey"])), rows)
        versions = self._versions(merged["profileId"])
        for old in versions:  # 같은 jobId 다시 부름 — 버전을 거슬러 그 작업의 첫 결과
            if self._owner(old["s3Key"]) == req.job_id:
                return _result(old)
        version = int(versions[0]["version"]) + 1 if versions else 1
        # 앞 시도가 S3까지만 쓰고 끊겼으면 그 파일 내용(createdAt · createdBy …)으로 이어서 등록
        doc = self._stored(merged["profileId"], version, req.job_id)
        if doc is None:
            merged |= {"version": version, "createdBy": req.approver}
            merged["createdAt"] = iso_ms(self.now())
            doc = self._doc(merged)
            if bad := errors(self.check(doc, self._pages(job, doc))):
                detail = "; ".join(f"{i.point_id or '-'} {i.code}: {i.message}" for i in bad[:10])
                raise ApiError(409, "CONFLICT", "규칙 검사를 통과하지 못했습니다.", detail)
            doc = self._put_profile(doc, req.job_id)
        stored = doc.model_dump(by_alias=True, mode="json")
        # 등록부 칸은 ProfileVersion 칸 + vendor · model · docVersion · s3Key · docHash만
        item = {
            "profileId": doc.profile_id,
            "version": version,
            "createdAt": stored["createdAt"],
            "createdBy": doc.created_by,
            "reason": "human_edit" if edited else "approved",
            "pointsCount": len(doc.points),
            "vendor": doc.device.vendor,
            "model": doc.device.model,
            "docVersion": doc.device.doc_version,
            "s3Key": profile_key(doc.profile_id, version),
            "docHash": doc.source_doc_hash,
        }
        try:
            self.registry.put_item(Item=item, ConditionExpression="attribute_not_exists(profileId)")
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
            raise ApiError(
                409, "CONFLICT", "같은 버전이 이미 등록됐습니다.", item["s3Key"]
            ) from exc
        return _result(item)

    def _job(self, job_id: str) -> dict:
        job = self.jobs.get_item(Key={"jobId": job_id}).get("Item")
        if job is None:
            raise ApiError(404, "NOT_FOUND", "작업이 없습니다.", job_id)
        if job.get("status") not in ("review", "approved") or not job.get("draftKey"):
            detail = f"status={job.get('status')}, draftKey={job.get('draftKey')}"
            raise ApiError(409, "CONFLICT", "확정할 수 있는 상태가 아닙니다.", detail)
        return plain(job)

    def _rows(self, job_id: str) -> list[dict]:
        return _query(self.points, KeyConditionExpression=Key("jobId").eq(job_id))

    def _versions(self, profile_id: str) -> list[dict]:
        """등록부의 그 프로파일 버전 전부 (최신부터)."""
        cond = Key("profileId").eq(profile_id)
        return _query(self.registry, KeyConditionExpression=cond, ScanIndexForward=False)

    def _get(self, key: str) -> bytes:
        return self.s3.get_object(Bucket=self.bucket, Key=key)["Body"].read()

    def _owner(self, key: str) -> str | None:
        try:
            return self.s3.head_object(Bucket=self.bucket, Key=key)["Metadata"].get("job-id")
        except ClientError:
            return None

    def _doc(self, merged: dict) -> ProfileDoc:
        try:
            doc = ProfileDoc.model_validate(merged)
        except ValidationError as exc:
            raise ApiError(
                400, "VALIDATION_FAILED", "사람 수정이 프로파일 모양과 맞지 않습니다.", str(exc)
            ) from exc
        if self.read_blocks:  # 주소를 고쳤으면 읽기 묶음도 다시 (core/generate)
            doc.read_blocks = self.read_blocks(doc.points)
        return doc

    def _pages(self, job: dict, doc: ProfileDoc) -> dict[int, str] | None:
        doc_key, pages = (job.get("doc") or {}).get("docKey"), {}
        if not doc_key:  # 문서 없는 작업 — 근거 쪽 글자가 없다
            return None
        for n in sorted({p.evidence.page for p in doc.points}):
            try:
                pages[n] = self._get(page_key(doc_key, n, "txt")).decode("utf-8")
            except (ClientError, ValueError, TypeError):
                continue
        return pages or None

    def _stored(self, profile_id: str, version: int, job_id: str) -> ProfileDoc | None:
        """이미 있는 profile.json — 없으면 None, 다른 작업 것이면 409, 이 작업 것이면 그 내용."""
        key = profile_key(profile_id, version)
        try:
            obj = self.s3.get_object(Bucket=self.bucket, Key=key)
        except self.s3.exceptions.NoSuchKey:
            return None
        if obj["Metadata"].get("job-id") != job_id:
            raise ApiError(409, "CONFLICT", "같은 버전이 이미 있습니다.", key)
        return ProfileDoc.model_validate_json(obj["Body"].read())

    def _put_profile(self, doc: ProfileDoc, job_id: str) -> ProfileDoc:
        key = profile_key(doc.profile_id, doc.version)
        body = doc.model_dump_json(by_alias=True, exclude_unset=True).encode("utf-8")
        try:
            self.s3.put_object(
                Bucket=self.bucket,
                Key=key,
                Body=body,
                IfNoneMatch="*",
                ContentType="application/json",
                Metadata={"job-id": job_id},
            )
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "PreconditionFailed":
                raise
            return self._stored(doc.profile_id, doc.version, job_id) or doc  # 동시에 쓴 같은 작업
        return doc


def _query(table, **kw) -> list[dict]:
    items: list[dict] = []
    while True:
        page = table.query(**kw)
        items += page["Items"]
        if "LastEvaluatedKey" not in page:
            return plain(items)
        kw["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _pending(row: dict) -> bool:
    return row.get("confidence") == "review" and row.get("reviewStatus") == "pending"


def _result(item: dict) -> FinalizeResult:
    return FinalizeResult(
        profileId=item["profileId"],
        profileVersion=int(item["version"]),
        s3Key=item["s3Key"],
        pointsCount=int(item["pointsCount"]),
        vendor=item["vendor"],
        model=item["model"],
    )


def registry_candidates(registry, vendor: str, model: str) -> list[dict]:
    """I5 — 등록부에서 제조사 · 모델이 같은 프로파일의 최신 버전 (score 1.0). 비교 키(core/names)로 맞추므로
    이미 "LSELECTRIC"으로 저장된 프로파일도 "LS ELECTRIC" 장치의 후보가 됩니다."""
    latest: dict[str, int] = {}
    kw: dict[str, Any] = {}
    while True:
        page = registry.scan(**kw)
        for item in plain(page["Items"]):
            if same_device(item.get("vendor"), item.get("model"), vendor, model):
                pid = item["profileId"]
                latest[pid] = max(latest.get(pid, 0), int(item["version"]))
        if "LastEvaluatedKey" not in page:
            break
        kw["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    return [{"profileId": p, "version": v, "score": 1.0} for p, v in sorted(latest.items())]
