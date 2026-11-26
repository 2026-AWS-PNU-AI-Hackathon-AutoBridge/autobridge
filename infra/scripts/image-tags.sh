#!/usr/bin/env bash
# infra/scripts/image-tags.sh — SSM의 이미지 태그를 cdk 컨텍스트 인자로 한 줄씩 출력
# 쓰는 법 (bash 4+ · CI): TAGS_RAW=$(bash scripts/image-tags.sh); mapfile -t TAGS <<< "$TAGS_RAW"; npx cdk deploy ... "${TAGS[@]}"
#   macOS 기본 bash 3.2에는 mapfile이 없음: TAGS=(); while IFS= read -r l; do TAGS+=("$l"); done < <(bash scripts/image-tags.sh)
# 배포 대상은 scripts/deploy-targets.sh가 합성 결과에서 고름 (태그 none인 앱 스택은 뺌).
# 태그를 synth 때 값으로 넘겨야 Lambda currentVersion · ECS 작업 정의가 새 이미지를 알아챕니다.
set -euo pipefail
for s in backend ai-api edge meter steps agent-runtime; do
  v=$(aws ssm get-parameter --region ap-northeast-2 --name "/autobridge/$s/image-tag" --query Parameter.Value --output text)
  printf -- '-c\ntag:%s=%s\n' "$s" "$v"
done
