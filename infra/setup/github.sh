#!/usr/bin/env bash
# GitHub 조직 · 레포 설정 (여러 번 실행해도 결과가 같음). 순서는 docs/infra/deploy.md "1. 레포" · "6. 레포 변수".
#
#   1) 빈 레포를 만들고 main · develop을 push한 뒤 실행 — 레포가 없으면 빈 레포만 만들고 멈춤
#      ORG=<조직> bash infra/setup/github.sh
#   2) Bootstrap 스택 배포 뒤 출력값과 함께 다시 실행 — 레포 변수를 채움
#      ORG=<조직> FRONTEND_DEPLOY_ROLE_ARN=... WEB_BUCKET=... bash infra/setup/github.sh
#
# 필요: gh 로그인(scope: admin:org, repo, project, workflow), jq
# 선택 환경 변수:
#   REPO            레포 이름 (기본 autobridge — infra/lib/stacks/bootstrap.ts의 GITHUB_REPO와 같아야 함)
#   TEAM_MEMBERS    '{"FE":"<login>","BE":"<login>","AI":"<login>"}' — FE → team-frontend, BE → team-backend, AI → team-ai
#   DEPLOY_FREEZE   true | false — 주면 그 값으로, 안 주면 레포 변수가 없을 때만 true로 만듦(자동 배포 멈춤)
#   PUBLIC_URL      화면 주소 (기본값은 예시 https://autobridge-ai.duckdns.org — 배포할 도메인으로, infra/lib/config/env.ts PUBLIC_URL과 같게)
#   FRONTEND_DEPLOY_ROLE_ARN · BACKEND_DEPLOY_ROLE_ARN · AI_DEPLOY_ROLE_ARN · INFRA_DEPLOY_ROLE_ARN
#   AI_EVAL_ROLE_ARN · INFRA_PLAN_ROLE_ARN · WEB_BUCKET · CF_DISTRIBUTION_ID   (Bootstrap · Web 스택 출력)
set -euo pipefail
: "${ORG:?ORG=<GitHub 조직 이름>이 필요합니다}"
cd "$(dirname "$0")/../.."   # 레포 최상위 (.github/labels.json · rulesets/)
REPO="${REPO:-autobridge}"
FULL="$ORG/$REPO"
TEAMS=(team-frontend team-backend team-ai)
# 배포 job의 GitHub 환경 — bootstrap.ts DEPLOY_ENVIRONMENTS와 같아야 함 (역할마다 자기 환경의 토큰만 믿음)
ENVIRONMENTS=(aws-infra aws-backend aws-ai aws-frontend)
say() { printf '\n== %s\n' "$*"; }

say "레포"
if ! gh repo view "$FULL" >/dev/null 2>&1; then
  gh repo create "$FULL" --public >/dev/null   # 빈 레포 — 첫 커밋은 코드 push가 만듦
  echo "빈 레포 $FULL 을 만들었습니다. main · develop을 push한 뒤 이 스크립트를 다시 실행하세요."
  exit 0
fi
for b in main develop; do
  gh api "repos/$FULL/branches/$b" >/dev/null 2>&1 \
    || { echo "브랜치 $b 가 없습니다 — main · develop을 push한 뒤 다시 실행하세요."; exit 1; }
done

say "팀 · 팀원"
for t in "${TEAMS[@]}"; do
  gh api "orgs/$ORG/teams/$t" >/dev/null 2>&1 || gh api "orgs/$ORG/teams" -f name="$t" -f privacy=closed >/dev/null
  gh api -X PUT "orgs/$ORG/teams/$t/repos/$FULL" -f permission=push >/dev/null
done
if [ -n "${TEAM_MEMBERS:-}" ]; then
  jq -r 'to_entries[] | "\(.key)\t\(.value)"' <<<"$TEAM_MEMBERS" | while IFS=$'\t' read -r role login; do
    case "$role" in FE*) t=team-frontend ;; BE*) t=team-backend ;; AI*) t=team-ai ;; *) continue ;; esac
    gh api -X PUT "orgs/$ORG/teams/$t/memberships/$login" -f role=member >/dev/null   # 조직 밖이면 초대
  done
fi

say "기본 브랜치 develop · 합치기 방식 · Actions 기본 권한 · 취약점 알림"
gh api -X PATCH "repos/$FULL" -f default_branch=develop \
  -F allow_squash_merge=true -F allow_merge_commit=true -F allow_rebase_merge=false \
  -F delete_branch_on_merge=true -F allow_auto_merge=true -F has_wiki=false \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY \
  -f merge_commit_title=PR_TITLE -f merge_commit_message=PR_BODY >/dev/null
gh api -X PUT "repos/$FULL/actions/permissions/workflow" \
  -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false >/dev/null
gh api -X PUT "repos/$FULL/vulnerability-alerts" >/dev/null

say "라벨 (.github/labels.json과 같게 — 없는 라벨은 지움)"
jq -c '.[]' .github/labels.json | while read -r l; do
  gh label create "$(jq -r .name <<<"$l")" -R "$FULL" --force \
    --color "$(jq -r .color <<<"$l")" --description "$(jq -r .description <<<"$l")" >/dev/null
done
gh label list -R "$FULL" --limit 200 --json name --jq '.[].name' | while read -r name; do
  jq -e --arg n "$name" 'any(.[]; .name == $n)' .github/labels.json >/dev/null || gh label delete "$name" -R "$FULL" --yes >/dev/null
done

say "브랜치 규칙 (.github/rulesets/main.json · develop.json) — 첫 push 뒤에 걸어야 push가 막히지 않음"
for b in main develop; do
  id=$(gh api "repos/$FULL/rulesets" --jq ".[] | select(.name == \"$b\") | .id")
  if [ -n "$id" ]; then
    gh api -X PUT "repos/$FULL/rulesets/$id" --input ".github/rulesets/$b.json" >/dev/null
  else
    gh api -X POST "repos/$FULL/rulesets" --input ".github/rulesets/$b.json" >/dev/null
  fi
done

say "배포 환경 ${ENVIRONMENTS[*]} (main 브랜치만)"
for e in "${ENVIRONMENTS[@]}"; do
  echo '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}' \
    | gh api -X PUT "repos/$FULL/environments/$e" --input - >/dev/null
  if ! gh api "repos/$FULL/environments/$e/deployment-branch-policies" --jq '.branch_policies[].name' | grep -qx main; then
    gh api -X POST "repos/$FULL/environments/$e/deployment-branch-policies" -f name=main -f type=branch >/dev/null
  fi
done

say "보드 (Projects: AutoBridge 개발)"
num=$(gh project list --owner "$ORG" --format json --jq '.projects[] | select(.title == "AutoBridge 개발") | .number')
if [ -z "$num" ]; then
  num=$(gh project create --owner "$ORG" --title "AutoBridge 개발" --format json --jq .number)
  gh project field-create "$num" --owner "$ORG" --name "등급" --data-type SINGLE_SELECT --single-select-options "S,A,B" >/dev/null
  gh project field-create "$num" --owner "$ORG" --name "요청 팀" --data-type SINGLE_SELECT --single-select-options "frontend,backend,ai,infra" >/dev/null
fi
gh project link "$num" --owner "$ORG" --repo "$FULL" >/dev/null 2>&1 || true
grep -q "\"$ORG/$num\"" .github/ISSUE_TEMPLATE/task.yml \
  || echo "보드 번호 $num — .github/ISSUE_TEMPLATE/*.yml의 projects: [\"$ORG/$num\"]로 고치세요"

say "레포 변수"
setvar() {  # setvar <이름> <값> — 값이 있을 때만
  if [ -n "$2" ]; then gh variable set "$1" -R "$FULL" --body "$2" >/dev/null; echo "  $1"; fi
}
if [ -n "${DEPLOY_FREEZE:-}" ]; then
  setvar DEPLOY_FREEZE "$DEPLOY_FREEZE"
elif ! gh variable get DEPLOY_FREEZE -R "$FULL" >/dev/null 2>&1; then
  setvar DEPLOY_FREEZE true   # 처음에는 자동 배포를 멈춤 — 확인 뒤 false (docs/infra/deploy.md "12. 동결 풀기 · 화면")
fi
setvar PUBLIC_URL "${PUBLIC_URL:-https://autobridge-ai.duckdns.org}"
for v in FRONTEND_DEPLOY_ROLE_ARN BACKEND_DEPLOY_ROLE_ARN AI_DEPLOY_ROLE_ARN INFRA_DEPLOY_ROLE_ARN \
         AI_EVAL_ROLE_ARN INFRA_PLAN_ROLE_ARN WEB_BUCKET CF_DISTRIBUTION_ID; do
  setvar "$v" "${!v:-}"   # 워크플로가 vars.<이름>으로 읽음
done
echo "  DEPLOY_FREEZE = $(gh variable get DEPLOY_FREEZE -R "$FULL")"

say "OIDC sub 형식 — immutable subject면 bootstrap.ts에 레포 ID를 넘겨야 함 (docs/infra/deploy.md \"2. OIDC sub 확인\")"
gh api "repos/$FULL/actions/oidc/customization/sub" || true
echo "  레포 ID: $(gh api "repos/$FULL" --jq .id)"

say "끝 — 확인: Settings › Rules · Environments · Secrets and variables › Actions"
