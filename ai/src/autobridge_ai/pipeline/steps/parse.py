"""ParsePages — 쪽 묶음마다 표를 읽고(Haiku), 묶음이 모두 모이면 한 번 대조한다."""

from __future__ import annotations

from typing import Any

from autobridge_ai.core.parse_excel import parse_excel_manual
from autobridge_ai.core.parse_pdf import TableRow, combine_reads, read_ai_rows
from autobridge_ai.pipeline.claims import claim_combine, claim_group
from autobridge_ai.pipeline.common import (
    Event,
    begin,
    extract_key,
    remaining_s,
    source_file,
    step,
)
from autobridge_ai.pipeline.limits import GROUP_BUDGET_S
from autobridge_ai.pipeline.metering import metered
from autobridge_ai.store import s3
from autobridge_ai.store.dynamodb import raise_job_progress


@step
def parse(ev: Event, *, bedrock: Any = None, context: Any = None, **_: Any) -> dict[str, Any]:
    """표 읽기. Step Functions Map이 같은 입력으로 최대 4번 동시에 부른다.

    호출마다 아직 아무도 읽지 않는 묶음을 하나씩 가져가(`claim_group`) 읽고, 결과를 extract.json `reads`에
    더한다. Lambda 남은 시간이 `GROUP_BUDGET_S`보다 적으면 새 묶음을 가져가지 않고 끝낸다. 묶음이 모두
    모였으면 대조 실행권을 가져간 한 호출만 대조한다. passed는 대조까지 끝났는지다(false면 남은 묶음을
    Standardize가 이어 읽는다)."""
    begin(ev, "parse")
    return ev.out(passed=read_groups(ev, bedrock, context))


def read_groups(ev: Event, bedrock: Any, context: Any) -> bool:
    """남은 묶음을 시간 안에서 읽고, 모두 모였으면 대조까지 한다. 대조 결과(extract.parse)가 있으면 참이다."""
    key = extract_key(ev.job_id)
    extract = s3.get_json(key)
    if "parse" in extract:
        return True
    pdf = extract["inspection"]["docType"] == "text_pdf"
    groups: list[list[int]] = extract["inspection"]["pageGroups"] if pdf else [[]]
    with source_file(extract) as path:
        while remaining_s(context) >= GROUP_BUDGET_S:
            if (i := claim_group(key, len(groups))) is None:
                break
            try:
                with metered(ev, bedrock, f"쪽 묶음 {groups[i]}" if pdf else "Excel 열 의미") as m:
                    if pdf:
                        rows, bad = read_ai_rows(path, groups[i], client=m)
                        read = {
                            "rows": [r.model_dump(by_alias=True) for r in rows],
                            "failedPages": bad,
                        }
                        m.note = f"줄 {len(rows)} · 실패 쪽 {bad}"
                    else:
                        got = parse_excel_manual(path, client=m)
                        read = {"excel": got.model_dump(by_alias=True, mode="json")}
                        m.note = f"줄 {len(got.rows)}"
            except Exception:  # 표시를 풀어 다른 호출 · 재시도가 다시 읽게 한다
                s3.update_json(key, lambda x, i=i: x["reads"].pop(str(i), None))
                raise
            s3.update_json(key, lambda x, i=i, read=read: x["reads"].update({str(i): read}))
        extract = s3.get_json(key)
        reads = [extract["reads"].get(str(n), {}) for n in range(len(groups))]
        done = sum("claimedAt" not in r and bool(r) for r in reads)
        # 올리기만 한다 — 동시 호출 중 먼저 읽고 늦게 쓴 작은 값은 버린다
        raise_job_progress(ev.job_id, done, len(groups))
        if done < len(groups) or "parse" in extract or not claim_combine(key):
            return "parse" in extract
        try:
            if pdf:
                pairs = [
                    ([TableRow.model_validate(r) for r in x["rows"]], x["failedPages"])
                    for x in reads
                ]
                with metered(ev, bedrock, "대조 (겹친 쪽 · 쪽 다시 읽기)") as m:
                    combined = combine_reads(path, groups, pairs, client=m)
                    m.note = (
                        f"확인 필요 {combined.mismatched}줄 · 다시 읽은 쪽 {combined.retried_pages}"
                    )
                result = combined.model_dump(by_alias=True, mode="json")
            else:
                result = reads[0]["excel"]
        except Exception:  # 실행권을 풀어 재시도가 다시 가져가게 한다
            s3.update_json(key, lambda x: x.pop("combining", None))
            raise
        s3.update_json(key, lambda x: _finish_combine(x, result))
    return True


def _finish_combine(extract: dict[str, Any], result: dict[str, Any]) -> None:
    extract.pop("combining", None)
    extract["parse"] = result
