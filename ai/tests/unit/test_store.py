"""store/s3 — 수리 Agent가 읽는 쪽 글자 (moto)."""

from autobridge_ai.settings import get_settings
from autobridge_ai.store.s3 import page_key, read_page_text


def test_read_page_text(aws):
    s3, _ = aws
    key = page_key("doc1", 6, "txt")
    s3.put_object(Bucket=get_settings().bucket, Key=key, Body="SWAP 설정".encode())
    assert key == "pages/doc1/p6.txt"
    assert read_page_text("doc1", 6) == "SWAP 설정"
    assert read_page_text("doc1", 7) is None
