#!/usr/bin/env python3
# /// script
# requires-python = ">=3.13"
# dependencies = ["boto3>=1.40,<2"]
# ///
"""데모 설비(dev_demo_meter_1 · _2)를 실제 매뉴얼로 연결한다 — scripts/dev.sh가 backend를 띄운 뒤 부른다.

    (cd ai && uv run python ../scripts/local_demo.py)          # 이미 연결돼 있으면 건너뜀
    (cd ai && uv run python ../scripts/local_demo.py --force)  # 다시 연동

데모 설비는 가상 미터(LS ELECTRIC GIMAC1000)를 읽는다. 그 매뉴얼(시험 매뉴얼 목록 — scripts/local_api.py
load_manuals)로 실제 연동을 한 번 돌린다: A1 업로드 → A2 해석 → A4(deviceId = dev_demo_meter_1, 제조사 · 모델은
비워 파이프라인이 매뉴얼에서 읽게) → 파이프라인(실제 Bedrock) → 확인 필요 항목 확인 → B3 승인. 승인이 1번 설비를
그 프로파일로 등록하고 config Shadow를 바꾼다. 2번 설비는 같은 승인 프로파일로 등록한다(F4와 같은 결과, ID만 고정).
그래서 수리 Agent가 데모 설비의 프로파일 → 연동 작업 → 매뉴얼 쪽 글자를 따라 근거를 읽는다.

끝 코드: 0 연결됨(또는 이미 연결) · 2 매뉴얼 없음 · 3 연동 실패(Bedrock 자격 증명 등) — dev.sh가 안내한다.
"""

from __future__ import annotations

import argparse
import sys
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import local_seed
from local_api import VIRTUAL_METER, Api, integrate, load_manuals, manual_for

REQUEST = "전압, 전류, 유효전력, 누적 전력량, 역률, 주파수, 최대 디멘드 유효전력 연결해 줘"


def linked(devices: list[dict]) -> bool:
    """두 데모 설비가 모두 연동 작업으로 만든 프로파일(prof_job_…)을 쓰는지."""
    ids = {d["deviceId"]: d for d in devices}
    return all(
        (ids.get(d) or {}).get("profileId", "").startswith("prof_job_")
        for d, _, _ in local_seed.DEMO
    )


def main() -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--force", action="store_true", help="이미 연결돼 있어도 다시 연동")
    ap.add_argument(
        "--manifest",
        help="시험 매뉴얼 목록 (manifest.json 또는 폴더, 기본 AUTOBRIDGE_SAMPLE_MANUALS)",
    )
    args = ap.parse_args()
    api = Api()
    s, _me = api.login()
    if s != 200:
        print(f"✖ 개발용 로그인 {s} — backend가 local 프로필로 떠 있는지 확인")
        return 3
    _, body = api.get("/v1/devices")
    if not args.force and linked(body.get("items", [])):
        print("  데모 설비 2대는 이미 실제 매뉴얼 연동 프로파일을 씀 — 건너뜀 (--force로 다시)")
        return 0
    manual = manual_for(*VIRTUAL_METER, load_manuals(args.manifest))
    if manual is None:
        print("  ⚠ 가상 미터(GIMAC1000) 매뉴얼을 찾지 못했습니다 — AUTOBRIDGE_SAMPLE_MANUALS(manifest.json · 폴더) 또는"
              " AUTOBRIDGE_GIMAC_PDF를 주세요. README '빠른 시작' 참고")  # fmt: skip
        return 2
    device_id, name, floor = local_seed.DEMO[0]
    print(
        f"  {manual['id']} ({Path(manual['path']).name})로 {device_id} 연동 — 실제 Bedrock, 몇 분 걸림"
    )
    conn = local_seed.demo_connection()
    got = integrate(api, Path(manual["path"]), {"deviceId": device_id, "name": name, "site": local_seed.SITE,
                    "floor": floor}, conn, request=REQUEST, note="로컬 데모 시드 — 확인 필요 항목을 모두 확인 처리")  # fmt: skip
    if got.get("status") != "approved":
        print(f"  ✖ 연동이 승인까지 가지 못했습니다: {got.get('status')} {got.get('error') or ''}")
        return 3
    print(f"  승인 {got['jobId']} → {got['profileId']} v{got['profileVersion']} · 포인트 {got['points']}"
          f" (표준 {got['mapped']} · 확인 필요 {got['review']}) · {got.get('vendor')} / {got.get('model')}"
          f" · {got.get('elapsedS')}초 · 토큰 {got.get('tokens')}")  # fmt: skip
    for other_id, other_name, other_floor in local_seed.DEMO[1:]:
        local_seed.register_demo(other_id, other_name, other_floor, got["profileId"], got["profileVersion"],
                                 got.get("vendor") or "", got.get("model") or "", now=datetime.now(UTC))  # fmt: skip
        print(f"  {other_id} → 같은 프로파일로 등록")
    return 0


if __name__ == "__main__":
    sys.exit(main())
