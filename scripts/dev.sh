#!/usr/bin/env bash
# 로컬에서 한 번에 띄우기 — 저장소(컨테이너) → Agent Runtime · ai-api · 가상 미터 · 게이트웨이 · backend(호스트)
#   scripts/dev.sh            # 띄우기 (이미 떠 있는 것은 건너뜀)
#   scripts/dev.sh stop       # 모두 끄기 (호스트 프로세스 + docker compose stop)
#   scripts/dev.sh status     # 무엇이 떠 있는지
#   scripts/dev.sh restart    # 끄고 다시
# 로그 .local/logs/<이름>.log · PID .local/pids/<이름>.pid · 게이트웨이 Shadow .local/shadows.json
#
# DynamoDB · S3는 로컬 저장소(:8001 · :9000)에 가짜 키로, Bedrock · AgentCore만 이 컴퓨터의 실제 AWS 자격 증명
# (기본 프로필 또는 AWS_PROFILE)으로 간다. 자격 증명이 없으면 문서 읽기 · 해석 · Agent 단계가 UPSTREAM_AI_FAILED로 멈춘다.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOCAL="$ROOT/.local"
LOGS="$LOCAL/logs"
PIDS="$LOCAL/pids"
mkdir -p "$LOGS" "$PIDS"

# 포트 — backend 8080 · ai-api 8000 · Agent Runtime 8081 · 게이트웨이 8090 · 가상 미터 5020 (3000은 화면 dev 서버 몫)
AI_PORT=8000 RUNTIME_PORT=8081 EDGE_PORT=8090 METER_PORT=5020 BACKEND_PORT=8080

# 가짜 키가 남아 있으면 Bedrock이 실패하므로 지움
[ "${AWS_ACCESS_KEY_ID:-}" = "local" ] && unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN

export AUTOBRIDGE_ENV=local
export AWS_REGION="${AWS_REGION:-ap-northeast-2}"
export AUTOBRIDGE_BUCKET=autobridge-local
export AUTOBRIDGE_TABLE_PREFIX=autobridge_
export AUTOBRIDGE_DYNAMODB_ENDPOINT=http://localhost:8001
export AUTOBRIDGE_S3_ENDPOINT=http://localhost:9000
export AUTOBRIDGE_S3_PUBLIC_ENDPOINT=http://localhost:9000
export AUTOBRIDGE_INTERNAL_TOKEN=local-dev-token
export AUTOBRIDGE_IOT_MODE=local
export AUTOBRIDGE_SITE=main
export AUTOBRIDGE_EDGE_URL="http://localhost:$EDGE_PORT"
export AUTOBRIDGE_METER_HOST=127.0.0.1  # local_seed.py가 데모 설비 연결 주소로 씀
export AUTOBRIDGE_METER_PORT="$METER_PORT"
export AUTOBRIDGE_REPAIR_RUNTIME_ARN="http://localhost:$RUNTIME_PORT"
export AUTOBRIDGE_OPS_RUNTIME_ARN="http://localhost:$RUNTIME_PORT"
export AUTOBRIDGE_LOCAL_SHADOW_FILE="$LOCAL/shadows.json"
export AUTOBRIDGE_AI_API_URL="http://localhost:$AI_PORT"
export AUTOBRIDGE_METER_DEVICES='*'   # 로컬: 모든 설비가 가상 미터 하나를 봄 (C4)
export AUTOBRIDGE_PUBLIC_URL=http://localhost:3000
export PYTHONUNBUFFERED=1

alive() { [ -f "$PIDS/$1.pid" ] && kill -0 "$(cat "$PIDS/$1.pid")" 2>/dev/null; }

# start <이름> <폴더> <명령…> — 백그라운드로 띄우고 PID를 남김
start() {
  local name=$1 dir=$2; shift 2
  if alive "$name"; then echo "  $name 이미 실행 중 (pid $(cat "$PIDS/$name.pid"))"; return; fi
  (cd "$dir" || exit 1; nohup "$@" >"$LOGS/$name.log" 2>&1 </dev/null & echo $! >"$PIDS/$name.pid")
  echo "  $name 시작 (pid $(cat "$PIDS/$name.pid"), 로그 .local/logs/$name.log)"
}

# wait_http <이름> <주소> [초] — 응답할 때까지 기다림
wait_http() {
  local name=$1 url=$2 limit=${3:-60}
  for _ in $(seq "$limit"); do
    curl -fsS -o /dev/null "$url" 2>/dev/null && { echo "  $name 준비됨 ($url)"; return 0; }
    alive "$name" || { echo "✖ $name이 꺼졌습니다 — .local/logs/$name.log"; tail -20 "$LOGS/$name.log"; return 1; }
    sleep 1
  done
  echo "✖ $name이 ${limit}초 안에 답하지 않습니다 — .local/logs/$name.log"; return 1
}

# wait_port <이름> <포트> — TCP 포트가 열릴 때까지
wait_port() {
  for _ in $(seq 30); do
    nc -z 127.0.0.1 "$2" 2>/dev/null && { echo "  $1 준비됨 (:$2)"; return 0; }
    alive "$1" || { echo "✖ $1이 꺼졌습니다 — .local/logs/$1.log"; tail -20 "$LOGS/$1.log"; return 1; }
    sleep 1
  done
  echo "✖ $1 포트 $2가 열리지 않습니다"; return 1
}

up() {
  command -v docker >/dev/null || { echo "docker가 필요합니다"; exit 1; }
  command -v uv >/dev/null || { echo "uv가 필요합니다"; exit 1; }
  echo "▶ 저장소 (DynamoDB Local :8001 · S3 호환 :9000)"
  (cd "$ROOT" && docker compose up -d dynamodb s3) || exit 1
  echo "▶ 시드 (테이블 · 버킷)"
  (cd "$ROOT/ai" && uv sync --frozen -q && uv run --frozen python ../scripts/local_seed.py) || exit 1

  echo "▶ AWS 자격 증명 (Bedrock용)"
  local creds=0
  if (cd "$ROOT/ai" && uv run --frozen python -c "import boto3; boto3.Session().get_credentials().get_frozen_credentials()") >/dev/null 2>&1; then
    echo "  있음 (${AWS_PROFILE:-default} 프로필)"; creds=1
  else
    echo "  ⚠ 자격 증명을 읽지 못했습니다 — 'aws login'(또는 aws sso login) 뒤 다시 띄우세요. 그 전에는 Bedrock 단계가 실패합니다."
  fi

  echo "▶ Agent Runtime(수리 · 운영) · ai-api"
  start runtime "$ROOT/ai" uv run --frozen python -c \
    "from autobridge_ai.runtime.app import app; app.run(port=$RUNTIME_PORT)"
  start ai-api "$ROOT/ai" uv run --frozen uvicorn autobridge_ai.api.main:app --port "$AI_PORT"
  wait_http ai-api "http://localhost:$AI_PORT/health" || exit 1
  wait_http runtime "http://localhost:$RUNTIME_PORT/ping" || exit 1

  echo "▶ 가상 미터 · 게이트웨이"
  start meter "$ROOT/ai" uv run --frozen python -m autobridge_ai.meter.main
  wait_port meter "$METER_PORT" || exit 1
  start edge "$ROOT/ai" uv run --frozen python -m autobridge_ai.edge.main
  wait_http edge "http://localhost:$EDGE_PORT/health" || exit 1

  echo "▶ backend"
  local jar="$ROOT/backend/build/libs/app.jar"
  if [ ! -f "$jar" ] || [ -n "$(find "$ROOT/backend/src" "$ROOT/backend/build.gradle.kts" -newer "$jar" -print -quit)" ]; then
    echo "  bootJar 빌드 (소스가 jar보다 새로움)"
    (cd "$ROOT/backend" && ./gradlew bootJar -q) || exit 1
  fi
  start backend "$ROOT/backend" java -jar "$jar" --spring.profiles.active=local
  wait_http backend "http://localhost:$BACKEND_PORT/api/actuator/health/liveness" 120 || exit 1

  # 데모 설비 2대 = 가상 미터(GIMAC1000)의 실제 매뉴얼을 실제 파이프라인으로 연동 · 승인한 설비 (처음 한 번, 몇 분).
  # 매뉴얼 목록: AUTOBRIDGE_SAMPLE_MANUALS(manifest.json · 폴더) — README "빠른 시작"
  echo "▶ 데모 설비 (실제 매뉴얼 연동 · 승인 — scripts/local_demo.py)"
  local demo=3
  if [ "$creds" = 1 ]; then
    (cd "$ROOT/ai" && uv run --frozen python ../scripts/local_demo.py); demo=$?
  fi
  if [ "$demo" != 0 ]; then
    echo "  ⚠ 실제 매뉴얼로 연결하지 못해 데모 설비만 저장소 fixture 프로파일로 만듭니다 — 연결된 연동 작업 · 매뉴얼이"
    echo "    없어 수리 Agent가 근거 쪽을 읽지 못합니다. aws login · 매뉴얼 경로를 준비한 뒤:"
    echo "    (cd ai && uv run python ../scripts/local_demo.py --force)"
    (cd "$ROOT/ai" && uv run --frozen python ../scripts/local_seed.py --fixture-demo \
      && uv run --frozen python ../scripts/local_seed.py --fixture-demo --shadows) || exit 1
  fi

  cat <<EOF

모두 떴습니다.
  backend  http://localhost:$BACKEND_PORT/api   (개발용 로그인: 화면의 "개발용 로그인" 또는 backend/README.md)
  ai-api   http://localhost:$AI_PORT     게이트웨이 http://localhost:$EDGE_PORT     가상 미터 :$METER_PORT
  화면은 따로: (cd frontend && pnpm install && pnpm dev)   # :3000 → /api는 :8080
  끄기: scripts/dev.sh stop
EOF
}

down() {
  for name in backend edge meter ai-api runtime; do
    if alive "$name"; then
      local pid; pid=$(cat "$PIDS/$name.pid")
      pkill -TERM -P "$pid" 2>/dev/null; kill -TERM "$pid" 2>/dev/null
      for _ in $(seq 15); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
      kill -0 "$pid" 2>/dev/null && { pkill -KILL -P "$pid" 2>/dev/null; kill -KILL "$pid" 2>/dev/null; }
      echo "  $name 끔"
    fi
    rm -f "$PIDS/$name.pid"
  done
  (cd "$ROOT" && docker compose stop)
}

status() {
  for name in runtime ai-api meter edge backend; do
    if alive "$name"; then echo "  $name 실행 중 (pid $(cat "$PIDS/$name.pid"))"; else echo "  $name 꺼짐"; fi
  done
  (cd "$ROOT" && docker compose ps)
}

case "${1:-up}" in
  up | start) up ;;
  stop | down) down ;;
  restart) down; up ;;
  status) status ;;
  *) echo "사용: scripts/dev.sh [up|stop|status|restart]"; exit 2 ;;
esac
