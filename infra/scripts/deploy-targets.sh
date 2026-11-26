#!/usr/bin/env bash
# infra/scripts/deploy-targets.sh — 합성 결과(cdk.out)에서 배포할 스택과 뺄 스택을 고름 (docs/infra/ci-cd.md "배포 대상")
# 이미지 태그가 none인 앱 스택(템플릿에 autobridge-<서비스>:none 이미지)과 그것에 기대는 스택은 뺀다 — 이미지가 없어
# ECS 회로 차단기 · Lambda 생성이 실패하기 때문. 앱 릴리스가 SSM 태그를 쓰면 다음 infra 릴리스가 전부 배포한다.
# 쓰는 법: eval "$(bash scripts/deploy-targets.sh cdk.out)" → $deploy · $skip (스택 이름, 공백 구분)
set -euo pipefail
OUT="${1:-cdk.out}"
M="$OUT/manifest.json"
stacks=$(jq -r '.artifacts | to_entries[] | select(.value.type == "aws:cloudformation:stack") | .key' "$M")
has() { case " $1 " in *" $2 "*) return 0 ;; esac; return 1; }

skip=""
for s in $stacks; do
  tpl=$(jq -r --arg s "$s" '.artifacts[$s].properties.templateFile' "$M")
  if grep -Eq 'autobridge-[a-z-]+:none' "$OUT/$tpl"; then skip="$skip $s"; fi
done
changed=1
while [ "$changed" = 1 ]; do   # 뺀 스택에 기대는 스택도 뺌 (manifest dependencies, 끝까지)
  changed=0
  for s in $stacks; do
    has "$skip" "$s" && continue
    for d in $(jq -r --arg s "$s" '.artifacts[$s].dependencies // [] | .[]' "$M"); do
      if has "$skip" "$d"; then skip="$skip $s"; changed=1; break; fi
    done
  done
done
deploy=""
for s in $stacks; do has "$skip" "$s" || deploy="$deploy $s"; done
echo "deploy='${deploy# }'"
echo "skip='${skip# }'"
