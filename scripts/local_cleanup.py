#!/usr/bin/env python3
# /// script
# requires-python = ">=3.13"
# dependencies = ["boto3>=1.40,<2"]
# ///
"""시험이 만든 설비 정리 — 이름이 시험 앞말로 시작하는 설비를 로컬 저장소에서 지우고 게이트웨이가 더 읽지 않게 한다.

    (cd ai && uv run python ../scripts/local_cleanup.py)              # 이름이 "E2E"로 시작하는 설비
    (cd ai && uv run python ../scripts/local_cleanup.py --prefix 시험)  # 다른 앞말
    (cd ai && uv run python ../scripts/local_cleanup.py --dry-run)     # 지울 목록만

e2e(frontend `pnpm e2e`의 마무리 · scripts/local_e2e.py)가 만든 설비는 이름이 "E2E"로 시작한다. 공개 API에 설비
삭제가 없어서(계약 밖) 로컬 저장소(DynamoDB Local)에서 직접 지운다 — 로컬 전용(엔드포인트가 localhost가 아니면 거절).
지우는 것: autobridge_devices 항목 · 게이트웨이 Shadow(/local/shadow DELETE). 그 설비의 telemetry · 작업 기록 · 등록부
프로파일은 남긴다(작업 기록 · 등록부 화면의 시험 이력).
"""

from __future__ import annotations

import argparse
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import local_seed

PREFIX = "E2E"


def main() -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument(
        "--prefix", default=os.environ.get("E2E_PREFIX", PREFIX), help="지울 설비 이름 앞말"
    )
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    if not args.prefix.strip():
        print("앞말이 비었습니다 — 모든 설비를 지우지 않습니다")
        return 2
    if "localhost" not in local_seed.DDB and "127.0.0.1" not in local_seed.DDB:
        print(f"로컬 저장소가 아닙니다({local_seed.DDB}) — 지우지 않습니다")
        return 2
    ddb, _ = local_seed.stores()
    table = local_seed.PREFIX + "devices"
    items, kw = [], {}
    while True:
        page = ddb.scan(TableName=table, ProjectionExpression="deviceId, #n", ExpressionAttributeNames={"#n": "name"}, **kw)  # fmt: skip
        items += page["Items"]
        if "LastEvaluatedKey" not in page:
            break
        kw["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    mine = [(i["deviceId"]["S"], i.get("name", {}).get("S", "")) for i in items]
    mine = [(d, n) for d, n in mine if n.startswith(args.prefix) and not d.startswith("dev_demo_")]
    for device_id, name in mine:
        print(f"{'(지울 것)' if args.dry_run else '지움'} {device_id} {name}")
        if args.dry_run:
            continue
        ddb.delete_item(TableName=table, Key={"deviceId": {"S": device_id}})
        query = urllib.parse.urlencode({"thingName": f"autobridge-{device_id}"})
        req = urllib.request.Request(f"{local_seed.EDGE.rstrip('/')}/local/shadow?{query}", method="DELETE",
                                     headers={"X-Internal-Token": local_seed.TOKEN})  # fmt: skip
        try:
            urllib.request.urlopen(req, timeout=5).close()
        except OSError as exc:  # 게이트웨이가 꺼져 있으면 Shadow 파일은 다음에 다시 정리
            print(f"  게이트웨이 Shadow를 지우지 못함: {exc}")
    print(
        f"설비 {len(mine)}대 {'(지우지 않음)' if args.dry_run else '정리'} — 이름 앞말 {args.prefix!r}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
