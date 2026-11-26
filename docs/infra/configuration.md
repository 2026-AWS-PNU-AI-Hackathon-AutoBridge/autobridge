# 설정 값

인프라가 쓰고 넣는 설정 값의 목록이다. 비밀 값 자체는 레포에 두지 않는다.

## 환경 변수

ECS 작업 · Lambda · AgentCore Runtime에 CDK가 넣는 값이다. 받는 곳별 묶음은 [interfaces.md](interfaces.md#환경-변수)에 있다. 로컬 값은 레포 최상위의 `scripts/dev.sh` · `compose.yaml`에 있다.

| 이름 | 받는 곳 | 값 · 출처 |
|---|---|---|
| `AUTOBRIDGE_ENV` | 모두 | `aws` |
| `AWS_REGION` | ECS 작업 모두 | `ap-northeast-2` (Lambda는 런타임이 넣음) |
| `AUTOBRIDGE_SITE` | 모두 | `main` |
| `AUTOBRIDGE_BUCKET` | 모두 | `autobridge-aws-{account}` |
| `AUTOBRIDGE_TABLE_PREFIX` | 모두 | `autobridge_` |
| `SPRING_PROFILES_ACTIVE` | backend | `aws` |
| `AUTOBRIDGE_AUTH_MODE` | backend | `google` |
| `AUTOBRIDGE_PUBLIC_URL` | backend | 화면 주소 (`infra/lib/config/env.ts` `PUBLIC_URL`) |
| `AUTOBRIDGE_AI_API_URL` | backend | `http://ai-api:8000` (Service Connect) |
| `AUTOBRIDGE_EDGE_URL` | backend · ai-api · 게이트웨이 · 가상 미터 | `http://edge-gateway:8090` (Service Connect) |
| `AUTOBRIDGE_SFN_PIPELINE_ARN` | backend | `arn:aws:states:ap-northeast-2:<계정>:stateMachine:autobridge-pipeline` |
| `AUTOBRIDGE_IOT_ENDPOINT` | backend · ai-api · 게이트웨이 · 가상 미터 | IoT 스택이 조회한 `iot:Data-ATS` 끝점 (예: `xxxxxxxx-ats.iot.ap-northeast-2.amazonaws.com`) |
| `AUTOBRIDGE_IOT_MODE` | ai-api · 게이트웨이 · 가상 미터 | `aws` |
| `AUTOBRIDGE_REPAIR_RUNTIME_ARN` · `AUTOBRIDGE_OPS_RUNTIME_ARN` | ai-api · 파이프라인 · 경보 Lambda | Agent 스택의 Runtime ARN |
| `AUTOBRIDGE_AGENT` | AgentCore Runtime | `repair` · `ops` |
| `AUTOBRIDGE_METER_PORT` | 가상 미터 | `5020` (게이트웨이는 미터 주소를 설비마다 config Shadow의 `connection`으로 받음) |
| `GOOGLE_CLIENT_ID` · `GOOGLE_CLIENT_SECRET` | backend | Secrets Manager `autobridge/google-oauth`의 JSON 키 |
| `AUTOBRIDGE_SESSION_KEY` | backend | Secrets Manager `autobridge/session-key` |
| `AUTOBRIDGE_ADMIN_EMAILS` | backend | Secrets Manager `autobridge/admin-emails` |
| `AUTOBRIDGE_EDGE_SECRET` | backend | Secrets Manager `autobridge/edge-secret` |
| `AUTOBRIDGE_INTERNAL_TOKEN` | backend · ai-api · 게이트웨이 | Secrets Manager `autobridge/internal-token` |
| `AUTOBRIDGE_METER_DEVICES` | backend · 가상 미터 | SSM `/autobridge/meter-devices` |
| `AUTOBRIDGE_ALLOWED_EMAILS` · `AUTOBRIDGE_ALLOWED_DOMAINS` | backend | SSM `/autobridge/allowed-emails` · `/autobridge/allowed-domains` |

비밀 · SSM 값은 ECS가 **작업을 시작할 때** 읽는다. 값을 바꾸면 그 값을 받는 서비스를 새로 배포해야 적용된다([operations.md](operations.md#운영-값-바꾸기)).

## SSM 파라미터

| 이름 | 만드는 쪽 | 쓰는 쪽 | 값 |
|---|---|---|---|
| `/autobridge/meter-devices` | Data 스택 (초깃값 `,`) | 사람 | 가상 미터로 다루는 설비 deviceId, 쉼표 구분. `*`는 쓰지 않음(backend가 aws에서 거부) |
| `/autobridge/allowed-emails` | Data 스택 (초깃값 `,`) | 사람 | 로그인 허용 이메일, 쉼표 구분 |
| `/autobridge/allowed-domains` | Data 스택 (초깃값 `,`) | 사람 | 로그인 허용 도메인, 쉼표 구분 (예: `example.com`) |
| `/autobridge/<서비스>/image-tag` (6개) | 사람 (첫 배포, `none`) | 앱 CI | 배포된 이미지 태그 = 커밋 SHA. `<서비스>`는 `backend` · `ai-api` · `edge` · `meter` · `steps` · `agent-runtime` |
| `/autobridge/infra/deployed-ref` | 사람 (첫 배포, `none`) | infra CI | 스모크를 통과한 마지막 infra 배포 커밋 (자동 롤백 기준) |

- SSM은 빈 값을 받지 않아 빈 목록은 `,`로 둔다(읽는 쪽이 빈 칸을 버림).
- 운영 목록 3개는 CloudFormation이 템플릿 값이 바뀔 때만 덮어쓴다. 템플릿 값(`,`)을 바꾸지 않으면 사람이 넣은 값은 배포해도 남는다.

## Secrets Manager 비밀

이름은 `autobridge/<이름>`이고 모두 Bootstrap 스택에 있다.

| 이름 | 값 | 쓰는 곳 |
|---|---|---|
| `internal-token` | 자동 생성 (48자) | backend ↔ ai-api · 게이트웨이 `X-Internal-Token` |
| `origin-verify` | 자동 생성 | CloudFront → ALB `X-Origin-Verify` (ALB 규칙 · CloudFront 원본 헤더에 배포 때 들어감) |
| `edge-secret` | 자동 생성 | 입구 Caddy → backend `X-Edge-Secret` |
| `session-key` | 자동 생성 | backend 세션 서명 |
| `google-oauth` | 사람이 넣음 — JSON `{"GOOGLE_CLIENT_ID": "…", "GOOGLE_CLIENT_SECRET": "…"}` | backend Google 로그인 |
| `admin-emails` | 사람이 넣음 — 쉼표 구분 (예: `admin@example.com`) | backend 관리자 |
| `duckdns-token` | 사람이 넣음 | DuckDNS A 레코드를 다시 맞출 때 쓰는 토큰 보관 (코드는 읽지 않음) |

사람이 넣는 비밀은 CDK가 값 없이 만들어 재배포로 덮이지 않는다. 자동 교체는 켜지 않는다 — 무작위 토큰은 그것을 쓰는 서비스를 함께 다시 띄워야 하기 때문이다([operations.md](operations.md#비밀-바꾸기)).

## 레포 변수 · 환경

[`infra/setup/github.sh`](../../infra/setup/github.sh)가 만든다. 워크플로는 `vars.<이름>`으로 읽는다.

| 변수 | 값 · 출처 | 쓰는 워크플로 |
|---|---|---|
| `DEPLOY_FREEZE` | `true` · `false`. 없으면 `true`로 만듦 | 모든 배포 (`true`면 main 푸시로 배포 안 함) |
| `PUBLIC_URL` | 화면 주소 (`github.sh` 기본값 = `env.ts` `PUBLIC_URL`) | `smoke.yml` |
| `INFRA_DEPLOY_ROLE_ARN` | Bootstrap 출력 `InfraDeployRoleArn` | `infra.yml` 배포 · 롤백 · 스모크 L2 |
| `BACKEND_DEPLOY_ROLE_ARN` | Bootstrap 출력 `BackendDeployRoleArn` | `backend.yml` 배포 |
| `AI_DEPLOY_ROLE_ARN` | Bootstrap 출력 `AiDeployRoleArn` | `ai.yml` 배포 · 스모크 L2 |
| `FRONTEND_DEPLOY_ROLE_ARN` | Bootstrap 출력 `FrontendDeployRoleArn` | `frontend.yml` 배포 |
| `AI_EVAL_ROLE_ARN` | Bootstrap 출력 `AiEvalRoleArn` | `ai.yml` PR 정확도 회귀 |
| `INFRA_PLAN_ROLE_ARN` | Bootstrap 출력 `InfraPlanRoleArn` | `infra.yml` PR `cdk diff` |
| `WEB_BUCKET` | Web 출력 `WebBucket` (`autobridge-web-<계정>`) | `frontend.yml` |
| `CF_DISTRIBUTION_ID` | Web 출력 `CfDistributionId` | `frontend.yml` |

배포 환경 `aws-infra` · `aws-backend` · `aws-ai` · `aws-frontend`는 `main` 브랜치에서만 쓸 수 있다. 레포 비밀(Actions secrets)은 쓰지 않는다.

## cdk 컨텍스트

| 키 | 기본 | 뜻 |
|---|---|---|
| `tag:<서비스>` | 없음 → `none` | 앱 이미지 태그. CI가 `scripts/image-tags.sh`로 SSM 값을 넘김 |
| `autobridge:importGithubOidc` | `true` (`cdk.json`) | 계정에 있는 GitHub OIDC 공급자를 가져다 씀. 없으면 `false`로 바꿔 새로 만듦 |
| `autobridge:githubRepoId` (또는 env `GITHUB_REPO_ID`) | 없음 | 레포가 immutable OIDC subject를 쓸 때 레포 ID(숫자). 주면 두 sub 형식을 모두 믿음 |
| `autobridge:regressionSchedule` | `ENABLED` | `DISABLED`면 정기 시험 Scheduler를 끔 |

infra CI는 `tag:<서비스>`만 명령줄로 넘긴다. 계속 유지해야 하는 컨텍스트(`autobridge:githubRepoId` 등)는 `cdk.json`의 `context`에 넣어 커밋한다. 명령줄 `-c`로만 주면 다음 infra CI 배포가 그 값 없이 스택을 다시 배포한다.

## 다른 계정에 배포할 때 바꿀 값

코드 · 레포 설정에 고정된 값이다. 시험(`infra/test/`)은 이 상수를 import해 쓰므로 값을 바꿔도 jest가 그대로 통과한다.

| 값 | 위치 |
|---|---|
| GitHub 조직 · 레포 · 조직 ID (`GITHUB_ORG` · `GITHUB_REPO` · `GITHUB_ORG_ID`) | [`infra/lib/stacks/bootstrap.ts`](../../infra/lib/stacks/bootstrap.ts) |
| GitHub 조직 이름 (팀 · 보드 · 링크) | 레포 최상위 `.github/CODEOWNERS`(`@<조직>/team-*`) · `.github/ISSUE_TEMPLATE/*.yml`(`projects: ["<조직>/1"]`) · `.github/ISSUE_TEMPLATE/config.yml`(링크 2개) |
| 화면 주소 `PUBLIC_URL` (기본값 `https://autobridge-ai.duckdns.org`은 예시 — 배포할 도메인으로 바꿈) | [`infra/lib/config/env.ts`](../../infra/lib/config/env.ts) · [`infra/edge/Caddyfile`](../../infra/edge/Caddyfile) 사이트 주소 · `github.sh`의 `PUBLIC_URL` 기본값 |
| 리전 `ap-northeast-2` | [`infra/lib/config/env.ts`](../../infra/lib/config/env.ts) `REGION` · `scripts/image-tags.sh` · `e2e/smoke.sh` · 워크플로 `aws-region` |
| 테이블 접두사 · 사이트 (`TABLE_PREFIX` · `SITE`) | [`infra/lib/config/env.ts`](../../infra/lib/config/env.ts) — 앱 코드의 기본값과 계약 테이블 이름도 함께 바꿔야 함 |
| AZ · CloudFront 원본 접두사 목록 ID | [`infra/lib/stacks/network.ts`](../../infra/lib/stacks/network.ts) (`AZS` · `CLOUDFRONT_PREFIX_LIST`, 리전마다 다름) |
| Budgets 알림 금액 | [`infra/lib/stacks/ops.ts`](../../infra/lib/stacks/ops.ts) `BUDGET_ALERTS` |
| Caddy 버전 · sha256 | [`infra/lib/stacks/edge.ts`](../../infra/lib/stacks/edge.ts) `CADDY` |
| 팀 이름 (`team-frontend` · `team-backend` · `team-ai`) | `infra/setup/github.sh` · 레포 최상위 `.github/CODEOWNERS` |
