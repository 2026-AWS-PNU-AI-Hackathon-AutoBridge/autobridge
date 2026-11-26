#!/usr/bin/env bash
# 부분별 검사 — CI 검사 job의 핵심 명령을 그대로 돈다(이미지 빌드 · 취약점 · 화면 설계서 · e2e 제외).
# 사용: scripts/check.sh [ai|backend|frontend|infra|repo ...]   (없으면 다섯 모두)
#   repo = 레포 공통: 셸 스크립트(shellcheck) · 최상위 Python 스크립트(ruff) · 워크플로(actionlint · 재사용 워크플로 권한)
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ALL=(ai backend frontend infra repo)
FAILED=()

usage() {
  local IFS='|'
  echo "사용: scripts/check.sh [${ALL[*]} ...]" >&2
}

# 명령 하나를 보여 주고 실행한다. 여러 명령을 한 단계로 묶을 때는 아래처럼 함수를 만들어 넘긴다.
run() {
  echo "▶ $*"
  if ! "$@"; then
    echo "✖ 실패: $*"
    return 1
  fi
}

# 도구 판은 여기서 고정한다 (CI · 로컬 · pre-commit이 같은 판). uvx가 받아 둔 것을 쓴다
SHELLCHECK="shellcheck-py==0.11.0.1"
ACTIONLINT="actionlint-py==1.7.12.24"
shellcheck_pinned() { uvx --from "$SHELLCHECK" shellcheck "$@"; }
# actionlint는 run: 블록을 PATH의 shellcheck로 검사한다 — 같은 판을 앞에 둔다
actionlint_pinned() {
  local sc
  sc=$(uvx --from "$SHELLCHECK" python -c 'import shutil; print(shutil.which("shellcheck"))') || return 1
  PATH="$(dirname "$sc"):$PATH" uvx --from "$ACTIONLINT" actionlint "$@"
}

# 최상위 스크립트도 ai와 같은 ruff 판(ai/uv.lock)으로 본다. 설정은 최상위 ruff.toml
repo_ruff() { (cd "$ROOT/ai" && uv run --frozen ruff "$@"); }
repo_python() { (cd "$ROOT/ai" && uv run --frozen python "$@"); }
ai_models_unchanged() { uv run poe gen-models && git diff --exit-code -- src/autobridge_ai/contracts/; }
frontend_types_unchanged() { pnpm gen:api && git diff --exit-code -- src/types/schema.d.ts; }
frontend_build() { pnpm build && pnpm size; }
contracts_valid() {
  uv run --no-project --with-requirements requirements-contract.txt python scripts/validate_contracts.py
}
openapi_lint() {
  npx redocly lint ../docs/contracts/openapi.public.json ../docs/contracts/openapi.internal.json
}

check_ai() {
  cd "$ROOT/ai" || return 1
  run uv sync --frozen \
    && run uv run ruff check . \
    && run uv run ruff format --check . \
    && run uv run pyright \
    && run uv run pytest -q -m "not contract and not eval and not integration" --cov=autobridge_ai \
    && run uv run pytest -q -m "integration and not contract and not eval" \
    && run ai_models_unchanged \
    && run uv run pytest -q -m contract
}

check_backend() {
  cd "$ROOT/backend" || return 1
  run ./gradlew spotlessCheck test integrationTest contractTest bootJar
}

check_frontend() {
  cd "$ROOT/frontend" || return 1
  run pnpm install --frozen-lockfile \
    && run frontend_types_unchanged \
    && run pnpm lint \
    && run pnpm typecheck \
    && run pnpm test --coverage \
    && run pnpm test:contract \
    && run frontend_build
}

check_infra() {
  cd "$ROOT/infra" || return 1
  run npm ci \
    && run contracts_valid \
    && run openapi_lint \
    && run npm run typecheck \
    && run npm run lint \
    && run npx cdk synth --quiet \
    && run npx jest
}

check_repo() {
  cd "$ROOT" || return 1
  local scripts=() f
  while IFS= read -r f; do scripts+=("$f"); done < <(git ls-files '*.sh')
  run shellcheck_pinned "${scripts[@]}" \
    && run repo_ruff check ../scripts ../infra/scripts \
    && run repo_ruff format --check ../scripts ../infra/scripts \
    && run actionlint_pinned \
    && run repo_python ../scripts/check_workflow_permissions.py
}

PARTS=("$@")
[ ${#PARTS[@]} -eq 0 ] && PARTS=("${ALL[@]}")
for p in "${PARTS[@]}"; do
  case " ${ALL[*]} " in
    *" $p "*) ;;
    *) echo "모르는 부분: $p" >&2; usage; exit 2 ;;
  esac
done
for p in "${PARTS[@]}"; do
  echo "════════ $p"
  "check_$p" || FAILED+=("$p")
done
if [ ${#FAILED[@]} -gt 0 ]; then
  echo "실패: ${FAILED[*]}"
  exit 1
fi
echo "모두 통과: ${PARTS[*]}"
