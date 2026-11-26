"""S3 경로 규칙 (계약의 S3 경로표). AI가 쓰는 곳: `pages/{docKey}/p{n}.png · p{n}.txt` 등."""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterable, Mapping
from pathlib import Path
from typing import Any

from botocore.exceptions import ClientError

from autobridge_ai.settings import Settings, get_settings
from autobridge_ai.store import client as _client

_DOC_KEY = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def s3_client(settings: Settings | None = None):
    return _client("s3", settings)


def page_key(doc_key: str, page: int, ext: str) -> str:
    """근거 뷰어용 쪽 파일 경로. docKey는 경로를 벗어나지 못하게 글자를 제한합니다."""
    return f"pages/{_checked(doc_key)}/p{page}.{ext}"


def _checked(key: str) -> str:
    if not _DOC_KEY.fullmatch(key):
        raise ValueError(f"키 형식이 아닙니다: {key!r}")
    return key


def source_key(doc_key: str, ext: str) -> str:
    """올린 매뉴얼 `uploads/{docKey}/source.{ext}`."""
    return f"uploads/{_checked(doc_key)}/source.{_checked(ext)}"


def profile_key(profile_id: str, version: int) -> str:
    """확정 프로파일 `profiles/{profileId}/v{version}/profile.json` (backend aws/S3Keys와 같은 규칙)."""
    return f"profiles/{profile_id}/v{int(version)}/profile.json"


def job_key(job_id: str, name: str) -> str:
    """작업 중간 결과 `jobs/{jobId}/extract.json · profile.draft.json`."""
    if name not in ("extract.json", "profile.draft.json"):
        raise ValueError(f"계약에 없는 중간 결과입니다: {name}")
    return f"jobs/{_checked(job_id)}/{name}"


def put_json(
    key: str,
    value,
    *,
    metadata: Mapping[str, str] | None = None,
    client=None,
    bucket: str | None = None,
) -> str:
    body = json.dumps(value, ensure_ascii=False).encode("utf-8")
    (client or s3_client()).put_object(
        Bucket=bucket or get_settings().bucket,
        Key=key,
        Body=body,
        ContentType="application/json",
        Metadata=dict(metadata or {}),
    )
    return key


def get_json_meta(
    key: str, *, client=None, bucket: str | None = None
) -> tuple[Any, dict[str, str]]:
    """JSON 값과 사용자 메타데이터(x-amz-meta-*)."""
    obj = (client or s3_client()).get_object(Bucket=bucket or get_settings().bucket, Key=key)
    return json.loads(obj["Body"].read()), obj.get("Metadata") or {}


def download(key: str, path: Path, *, client=None, bucket: str | None = None) -> Path:
    """객체를 파일로 내려받는다 (큰 원본을 메모리에 올리지 않게)."""
    (client or s3_client()).download_file(bucket or get_settings().bucket, key, str(path))
    return path


def get_bytes(key: str, *, client=None, bucket: str | None = None) -> bytes:
    obj = (client or s3_client()).get_object(Bucket=bucket or get_settings().bucket, Key=key)
    return obj["Body"].read()


def get_json(key: str, *, client=None, bucket: str | None = None):
    return json.loads(get_bytes(key, client=client, bucket=bucket))


def update_json(
    key: str, change: Callable[[dict], object], *, tries: int = 8, client=None, bucket=None
) -> dict:
    """읽어서 고친 뒤 If-Match(읽은 ETag)로 씁니다 — 동시에 쓰는 호출(ParsePages Map)끼리 덮지 않게.
    다른 호출이 먼저 썼으면(412) 다시 읽어 고칩니다. 고친 값을 돌려줍니다."""
    client = client or s3_client()
    bucket = bucket or get_settings().bucket
    for _ in range(tries):
        obj = client.get_object(Bucket=bucket, Key=key)
        value = json.loads(obj["Body"].read())
        change(value)
        body = json.dumps(value, ensure_ascii=False).encode("utf-8")
        try:
            client.put_object(Bucket=bucket, Key=key, Body=body, IfMatch=obj["ETag"])
            return value
        except ClientError as exc:
            if exc.response["Error"]["Code"] not in (
                "PreconditionFailed",
                "ConditionalRequestConflict",
            ):
                raise
    raise RuntimeError(f"{key}를 {tries}번 다시 써도 다른 호출과 겹쳤습니다")


def put_pages(
    doc_key: str,
    pages: Iterable[tuple[int, bytes, str]],
    *,
    client=None,
    bucket: str | None = None,
) -> list[str]:
    """(쪽 번호, PNG, 글자)를 p{n}.png · p{n}.txt로 올리고 올린 키 목록을 돌려줍니다."""
    client = client or s3_client()
    bucket = bucket or get_settings().bucket
    keys: list[str] = []
    for page, png, text in pages:
        for ext, body, ctype in (
            ("png", png, "image/png"),
            ("txt", text.encode("utf-8"), "text/plain; charset=utf-8"),
        ):
            key = page_key(doc_key, page, ext)
            client.put_object(Bucket=bucket, Key=key, Body=body, ContentType=ctype)
            keys.append(key)
    return keys


def put_page_texts(doc_key: str, texts: Mapping[int, str], *, client=None) -> list[str]:
    """쪽(Excel은 시트) 글자만 p{n}.txt로 — 쪽 그림이 없는 문서도 수리 · 운영 Agent가 원문을 읽게."""
    client = client or s3_client()
    bucket = get_settings().bucket
    keys = []
    for page, text in texts.items():
        key = page_key(doc_key, page, "txt")
        client.put_object(
            Bucket=bucket,
            Key=key,
            Body=text.encode("utf-8"),
            ContentType="text/plain; charset=utf-8",
        )
        keys.append(key)
    return keys


def read_page_text(doc_key: str, page: int, *, client=None) -> str | None:
    """쪽 글자 `pages/{docKey}/p{n}.txt` (수리 Agent의 read_manual_page). 없으면 None."""
    client = client or s3_client()
    try:
        obj = client.get_object(Bucket=get_settings().bucket, Key=page_key(doc_key, page, "txt"))
    except client.exceptions.NoSuchKey:
        return None
    return obj["Body"].read().decode("utf-8")
