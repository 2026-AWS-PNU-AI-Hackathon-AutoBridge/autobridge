"""JSON 한 줄 로그 — 메시지 JSON 펼치기 · extra 칸 · 예외 · 처리기 하나."""

import io
import json
import logging

from autobridge_ai.logs import JsonFormatter, configure_logging


def _line(record: logging.LogRecord) -> dict:
    return json.loads(JsonFormatter().format(record))


def test_message_json_and_extra_fields_are_top_level():
    rec = logging.LogRecord("autobridge_ai.core.bedrock", logging.INFO, "f", 1, '{"step": "parse", "inputTokens": 3}', None, None)  # fmt: skip
    rec.jobId = "job_1"
    line = _line(rec)
    assert (line["level"], line["logger"], line["step"], line["inputTokens"], line["jobId"]) == ("INFO", "autobridge_ai.core.bedrock", "parse", 3, "job_1")  # fmt: skip


def test_plain_message_and_exception():
    try:
        raise ValueError("boom")
    except ValueError:
        import sys

        rec = logging.LogRecord("x", logging.ERROR, "f", 1, "실패 %s", ("a",), sys.exc_info())
    line = _line(rec)
    assert line["msg"] == "실패 a" and "ValueError: boom" in line["exc"]


def test_configure_logging_adds_one_handler(monkeypatch):
    monkeypatch.delenv("AWS_LAMBDA_FUNCTION_NAME", raising=False)
    root = logging.getLogger()
    before = list(root.handlers)
    try:
        configure_logging("DEBUG")
        configure_logging("INFO")
        ours = [h for h in root.handlers if getattr(h, "_autobridge", False)]
        assert len(ours) == 1 and root.level == logging.INFO
        stream = io.StringIO()
        assert isinstance(ours[0], logging.StreamHandler)
        ours[0].setStream(stream)
        logging.getLogger("autobridge_ai.t").info("hello", extra={"jobId": "j"})
        assert json.loads(stream.getvalue())["jobId"] == "j"
    finally:
        root.handlers[:] = before


def test_lambda_keeps_runtime_handler(monkeypatch):
    """Lambda는 런타임 처리기(요청 ID)를 두고 수준만 INFO로 — 기본 WARNING이면 토큰 기록이 버려짐."""
    monkeypatch.setenv("AWS_LAMBDA_FUNCTION_NAME", "autobridge-step-parse")
    monkeypatch.setenv("AWS_LAMBDA_LOG_FORMAT", "JSON")
    root = logging.getLogger()
    before, level = list(root.handlers), root.level
    runtime = logging.StreamHandler(io.StringIO())
    root.handlers[:] = [runtime]
    try:
        root.setLevel(logging.WARNING)
        configure_logging()
        assert root.handlers == [runtime] and root.level == logging.INFO
    finally:
        root.handlers[:] = before
        root.setLevel(level)
