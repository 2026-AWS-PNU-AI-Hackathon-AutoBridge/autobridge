"""JSON 한 줄 로그 — 모든 진입점(ai-api · 게이트웨이 · 가상 미터 · Runtime · Lambda)이 같은 모양으로 남긴다.

CloudWatch Logs Insights에서 칸으로 집계하려고 JSON으로 쓴다. 메시지 자체가 JSON 객체(Bedrock 호출 기록)면
그 칸을 줄 최상위에 펼친다. `extra={"jobId": …}`로 준 칸도 그대로 붙는다.
"""

from __future__ import annotations

import json
import logging
import os
import sys
from datetime import UTC, datetime

# LogRecord가 원래 가진 속성 — 이 밖의 속성은 extra로 들어온 칸
_RESERVED = frozenset(vars(logging.LogRecord("", 0, "", 0, "", None, None))) | {
    "message",
    "asctime",
}
_NOISY = ("botocore", "boto3", "urllib3", "s3transfer", "pymodbus", "awscrt")


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        message = record.getMessage()
        line: dict[str, object] = {
            "ts": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
        }
        fields = _object(message)
        line |= {"msg": fields.pop("msg", record.name)} if fields else {"msg": message}
        line |= {k: v for k, v in fields.items() if k not in line}
        line |= {k: v for k, v in vars(record).items() if k not in _RESERVED and k not in line}
        if record.exc_info:
            line["exc"] = self.formatException(record.exc_info)
        return json.dumps(line, ensure_ascii=False, default=str)


def _object(message: str) -> dict:
    if not message.startswith("{"):
        return {}
    try:
        value = json.loads(message)
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def configure_logging(level: str | None = None) -> None:
    """루트 로거를 JSON · `AUTOBRIDGE_LOG_LEVEL`(기본 INFO)로. 여러 번 불러도 처리기는 하나.

    Lambda는 런타임이 루트에 처리기를 이미 달아 두고(요청 ID를 붙임) 기본 수준이 WARNING이라 INFO 기록이
    버려진다 — 그 처리기는 두고 수준과 형식만 맞춘다(Lambda 로그 형식이 JSON이면 형식도 그대로)."""
    level = (level or os.environ.get("AUTOBRIDGE_LOG_LEVEL") or "INFO").upper()
    root = logging.getLogger()
    root.setLevel(level)
    for name in _NOISY:
        logging.getLogger(name).setLevel(max(logging.WARNING, root.level))
    if os.environ.get("AWS_LAMBDA_FUNCTION_NAME") and root.handlers:
        if os.environ.get("AWS_LAMBDA_LOG_FORMAT", "").upper() != "JSON":
            for handler in root.handlers:
                handler.setFormatter(JsonFormatter())
        return
    if not any(getattr(h, "_autobridge", False) for h in root.handlers):
        handler = logging.StreamHandler(sys.stdout)
        handler._autobridge = True  # type: ignore[attr-defined]
        handler.setFormatter(JsonFormatter())
        root.addHandler(handler)
