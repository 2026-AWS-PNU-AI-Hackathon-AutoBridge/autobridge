#!/usr/bin/env bash
# 배포 직후 스모크 L0 · L1 · L2 (.github/workflows/smoke.yml이 부름, 로컬에서도 LEVEL=1 PUBLIC_URL=... bash e2e/smoke.sh)
# 원칙: 아직 없는 것(화면 · 설비 · 배포 역할)은 실패가 아니라 건너뜀으로 적는다. 있는데 틀리면 실패.
set -uo pipefail
LEVEL="${LEVEL:-0}"; URL="${PUBLIC_URL%/}"; HAS_AWS="${HAS_AWS:-false}"; RUN_ID="${RUN_ID:-local}"
REGION=ap-northeast-2; FAIL=0
ok()   { echo "[통과] $*"; }
skip() { echo "[건너뜀] $*"; }
bad()  { echo "[실패] $*"; FAIL=1; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$@"; }
# 같으면 통과, 다르면 실패 — 사용: same <받은 값> <바라는 값> <통과 문장> <실패 문장>
same() { if [ "$1" = "$2" ]; then ok "$3"; else bad "$4"; fi; }

if [ -z "$URL" ]; then
  [ "$LEVEL" -ge 2 ] && { echo "[실패] L2인데 PUBLIC_URL 없음"; exit 1; }
  skip "PUBLIC_URL 없음 — 모든 HTTP 검사"; exit 0
fi

# L0 — 화면 (CloudFront index.html)
c="$(code "$URL/")"
case "$c" in
  200) if curl -s --max-time 20 "$URL/" | grep -qi '<html'; then ok "화면 200"; else bad "화면 200이지만 HTML 아님"; fi ;;
  403|404) skip "화면 아직 없음 ($c)" ;;
  *) bad "화면 $c" ;;
esac
[ "$LEVEL" -ge 1 ] || exit $FAIL

# L1 — backend: 상태 · 로그인 전 401 · Google 로그인 시작 302 (모두 입구를 거침 — 입구 비밀 X-Edge-Secret이 붙어야 401 · 302)
c="$(code "$URL/api/actuator/health/liveness")"; same "$c" 200 "Spring liveness 200" "Spring liveness $c"
c="$(code "$URL/api/v1/me")"; same "$c" 401 "로그인 전 /api/v1/me 401" "로그인 전 /api/v1/me $c (401이어야 함)"
c="$(code "$URL/api/oauth2/authorization/google")"; same "$c" 302 "Google 로그인 시작 302" "Google 로그인 시작 $c (302여야 함)"
[ "$LEVEL" -ge 2 ] || exit $FAIL

# L2 — ai-api 연결(downstream) · AWS 쪽
c="$(code "$URL/api/actuator/health/downstream")"; same "$c" 200 "downstream(ai-api) 200" "downstream(ai-api) $c"
if [ "$HAS_AWS" != true ]; then bad "L2인데 AWS 자격 없음 (INFRA_DEPLOY_ROLE_ARN · AI_DEPLOY_ROLE_ARN)"; exit 1; fi

# 파이프라인 드라이런 (PipelineInput.dryRun=true — Bedrock · Textract를 부르지 않고 테이블에 쓰지 않음)
SFN="$(aws stepfunctions list-state-machines --region $REGION --query "stateMachines[?name=='autobridge-pipeline'].stateMachineArn | [0]" --output text 2>/dev/null)"
if [ -z "$SFN" ] || [ "$SFN" = None ]; then bad "파이프라인 상태 머신 autobridge-pipeline 없음"
else
  EX="$(aws stepfunctions start-execution --region $REGION --state-machine-arn "$SFN" --name "smoke-$RUN_ID-$RANDOM" \
        --input "{\"jobId\":\"smoke-$RUN_ID\",\"entry\":\"full\",\"fault\":null,\"deviceId\":null,\"dryRun\":true}" --query executionArn --output text 2>/dev/null)"
  ST=RUNNING
  for _ in $(seq 1 30); do
    ST="$(aws stepfunctions describe-execution --region $REGION --execution-arn "$EX" --query status --output text 2>/dev/null)"
    [ "$ST" = RUNNING ] || break; sleep 5
  done
  same "$ST" SUCCEEDED "파이프라인 드라이런 SUCCEEDED" "파이프라인 드라이런 $ST"
fi

# Agent 런타임 2개 모두 READY
for name in autobridge_repair autobridge_ops; do
  st="$(aws bedrock-agentcore-control list-agent-runtimes --region $REGION --query "agentRuntimes[?agentRuntimeName=='$name'].status | [0]" --output text 2>/dev/null)"
  same "$st" READY "Agent 런타임 $name READY" "Agent 런타임 $name ${st:-조회 실패}"
done

# 현장 값 — 가상 미터 목록(SSM /autobridge/meter-devices)의 첫 설비가 30초 안에 값을 보냈는지. 목록이 비면 건너뜀
# (아무 설비나 고르면 미터 없는 설비 · 예외 시험을 걸어 둔 설비가 걸려 오탐이 남)
if ! LIST="$(aws ssm get-parameter --region $REGION --name /autobridge/meter-devices --query Parameter.Value --output text 2>&1)"; then
  bad "가상 미터 목록 조회 실패: $LIST"
else
  DEV="$(tr ',' '\n' <<< "$LIST" | tr -d ' ' | grep -m1 . || true)"
  if [ -z "$DEV" ]; then skip "가상 미터 설비 없음 — 현장 값"
  else
    age=""
    for _ in $(seq 1 12); do
      TS="$(aws dynamodb query --region $REGION --table-name autobridge_telemetry --key-condition-expression 'deviceId = :d' \
           --expression-attribute-values "{\":d\":{\"S\":\"$DEV\"}}" --no-scan-index-forward --max-items 1 --query 'Items[0].tsMs.N' --output text 2>/dev/null)"
      if [[ "$TS" =~ ^[0-9]+$ ]]; then age=$(( $(date +%s) * 1000 - TS )); [ "$age" -lt 30000 ] && break; fi
      sleep 5
    done
    if [ -n "$age" ] && [ "$age" -lt 30000 ]; then ok "설비 $DEV 현장 값 ${age}ms 전"
    else bad "설비 $DEV 현장 값이 30초 넘게 없음 (${age:-값 없음}ms)"; fi
  fi
fi
exit $FAIL
