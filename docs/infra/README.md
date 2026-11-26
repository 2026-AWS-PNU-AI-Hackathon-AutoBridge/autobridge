# 인프라

AutoBridge를 AWS 서울 리전(`ap-northeast-2`)에 올리는 AWS CDK(TypeScript) 앱이다. 코드는 [`infra/`](../../infra/)에 있고, 배포는 GitHub Actions가 OIDC 역할로 한다. 평소 개발 · 검사에는 AWS 자격 증명이 필요 없다.

## 하는 일

- 네트워크 · 입구(HTTPS 도메인) · CloudFront · ALB · ECS 클러스터를 만든다.
- 계약([`docs/contracts/dynamodb-tables.json`](../contracts/dynamodb-tables.json))대로 DynamoDB 테이블 16개를 만들고, 데이터 버킷 · 운영 목록 SSM 파라미터를 둔다.
- 앱(backend · ai)이 올린 이미지로 ECS 서비스 · Lambda · Step Functions · AgentCore Runtime을 띄운다.
- IoT Core 규칙 · 경보 경로 · CloudWatch 경보 · Budgets · 정기 시험 Scheduler를 둔다.
- GitHub Actions가 쓰는 배포 역할 · ECR 저장소 · 비밀을 만든다.

## 구성

```text
브라우저 ─HTTPS→ 입구 EC2(Caddy, Elastic IP) ─HTTPS→ CloudFront ─┬─ /      → S3 웹 버킷 (frontend)
                                                                  └─ /api/* → ALB ─HTTP→ backend (ECS)
backend ─Service Connect→ ai-api ─→ edge-gateway(게이트웨이) ─Modbus→ virtual-meter(가상 미터)
backend ─StartExecution→ Step Functions autobridge-pipeline → 단계 Lambda → AgentCore Runtime(수리)
게이트웨이 ─MQTT→ IoT Core ─┬─ 규칙 → DynamoDB autobridge_telemetry
                            └─ 경보 규칙 → Lambda autobridge-alert → AgentCore Runtime(운영)
CloudWatch 경보 · Budgets → SNS autobridge-alerts → autobridge-alert · 사람 구독
```

화면 주소는 배포하면 생기며, [`infra/lib/config/env.ts`](../../infra/lib/config/env.ts)의 `PUBLIC_URL`로 정한다. 레포의 기본값(`https://autobridge-ai.duckdns.org`)은 예시이고, 지금 접속할 수 있는 서비스는 없다. 배포하는 사람이 자기 도메인으로 바꾼다([configuration.md](configuration.md#다른-계정에-배포할-때-바꿀-값)). 자원별 상세는 [resources.md](resources.md)에 있다.

## 스택

스택 생성 · 의존은 [`infra/lib/app.ts`](../../infra/lib/app.ts)의 `buildApp` 한 곳에 있고, CDK 앱([`infra/bin/autobridge.ts`](../../infra/bin/autobridge.ts))과 시험이 같은 함수를 부른다. 스택 코드는 [`infra/lib/stacks/`](../../infra/lib/stacks/)이다. 모든 자원에 태그 `project=autobridge`가 붙는다.

| 스택 | 리소스 | 기대는 스택 | 배포하는 쪽 |
|---|---|---|---|
| `AutoBridge-Bootstrap` | ECR 6 · GitHub OIDC 공급자 · Actions 역할 6 · Secrets Manager 비밀 7 · 입구용 Elastic IP | — | 처음 한 번 관리자, 이후 infra CI |
| `AutoBridge-Network` | VPC(퍼블릭 서브넷 2, NAT 없음) · 게이트웨이 엔드포인트(S3 · DynamoDB) · 보안 그룹 5 | — | infra CI |
| `AutoBridge-Data` | DynamoDB 테이블 16 · 데이터 버킷 `autobridge-aws-{account}` · 운영 목록 SSM 파라미터 3 | — | infra CI |
| `AutoBridge-Compute` | ECS 클러스터 `autobridge` · Service Connect 이름 공간 `autobridge` · ALB · backend 대상 그룹 | Network | infra CI |
| `AutoBridge-Web` | 웹 버킷 `autobridge-web-{account}` · CloudFront(`/` → S3, `/api/*` → ALB) · 보안 응답 헤더 | Compute | infra CI |
| `AutoBridge-Edge` | 입구 EC2 `autobridge-entry`(t4g.nano · Caddy) · Elastic IP 연결 · 자동 복구 경보 | Network · Web · Bootstrap | infra CI |
| `AutoBridge-IoT` | 텔레메트리 규칙 → `autobridge_telemetry` · 게이트웨이 Thing · 데이터 끝점 조회 | Data | infra CI |
| `AutoBridge-Agent` | AgentCore Runtime `autobridge_repair` · `autobridge_ops`와 실행 역할 | Data | infra CI · ai CI |
| `AutoBridge-Pipeline` | 단계 Lambda 9 + 경보 Lambda(별칭 `live`) · Step Functions `autobridge-pipeline` · 경보 실패 큐 | Data · Agent | infra CI · ai CI |
| `AutoBridge-Backend` | backend ECS 서비스 | Data · Network · Compute · IoT · Bootstrap | infra CI · backend CI |
| `AutoBridge-AiServices` | ai-api · 게이트웨이(edge) · 가상 미터(meter) ECS 서비스 | Data · Network · Compute · IoT · Bootstrap · Agent | infra CI · ai CI |
| `AutoBridge-Ops` | 경보 IoT 규칙 · SNS `autobridge-alerts` · CloudWatch 경보 3 · Budgets · 정기 시험 Scheduler | Pipeline | infra CI |

- 앱 스택(Agent · Pipeline · Backend · AiServices)의 이미지 태그는 cdk 컨텍스트 `tag:<서비스>`로 받는다. 태그가 `none`이면 infra CI가 그 스택과 그것에 기대는 스택을 배포에서 뺀다([ci-cd.md](ci-cd.md#배포-대상)).
- 앱 스택은 테이블 · 버킷 · 상태 머신 · ECR · SSM 파라미터를 **이름으로** 참조한다. 스택 출력으로 받는 것은 VPC · 보안 그룹 · 클러스터 · 대상 그룹 · IoT 끝점 · Bootstrap 비밀(전체 ARN) · Runtime ARN뿐이다.

## 왜 이렇게 구성했나

- **배포 역할은 부분별 GitHub 환경의 토큰만 믿는다.** `aws-infra` · `aws-backend` · `aws-ai` · `aws-frontend` 환경마다 역할이 따로 있어, 한 레포 안에서도 한 부분의 job이 다른 부분 역할을 쓸 수 없다.
- **운영 중 바꾸는 목록(가상 미터 · 로그인 허용 이메일 · 도메인)은 SSM 파라미터**이고 ECS 작업이 시작할 때 읽는다. 값만 바꾸고 서비스를 새로 띄우면 되며, CDK 배포가 사람이 넣은 값을 덮지 않는다.
- **DynamoDB 테이블 · 데이터 버킷은 `RETAIN`**, 테이블은 삭제 보호와 PITR을 켠다. 스택을 지우거나 실수해도 운영 데이터가 남는다.
- **CloudFront → ALB 구간은 HTTP이다.** DuckDNS가 CNAME을 지원하지 않아 ALB용 ACM 인증서를 검증할 수 없기 때문이다. 대신 ALB는 CloudFront가 붙이는 `X-Origin-Verify`, backend는 입구가 붙이는 `X-Edge-Secret`이 맞을 때만 요청을 받는다([operations.md](operations.md#보안)).
- **NAT 없이 퍼블릭 서브넷만** 쓴다. Fargate 작업은 공인 IP로 ECR · AWS API에 직접 나가고, 파이프라인 Lambda는 VPC 밖이다. 비용을 줄이기 위한 선택이다.
- **자격 증명 없이 합성된다.** lookup을 쓰지 않고 AZ · CloudFront 접두사 목록을 코드에 고정해, PR 검사 · 로컬 검사가 AWS 없이 돈다. cdk-nag(AwsSolutions)가 오류 수준이면 합성이 실패한다.

## 로컬 검사

준비: Node([`infra/.nvmrc`](../../infra/.nvmrc)) · npm · [uv](https://docs.astral.sh/uv/)(계약 검사)

```bash
cd infra
npm ci
npm run typecheck && npm run lint     # 타입 · lint(eslint + prettier --check)
npm run format                        # 형식 맞추기 (prettier --write · eslint --fix)
npx cdk synth --quiet                 # 합성 + cdk-nag (자격 증명 없이)
npx jest                              # 스택 시험 (CDK assertions, 스택마다 파일 하나)
uv run --no-project --with-requirements requirements-contract.txt python scripts/validate_contracts.py   # 계약 예시 · 테이블 정의
npx redocly lint ../docs/contracts/openapi.public.json ../docs/contracts/openapi.internal.json           # 계약 lint
```

레포 최상위의 `scripts/check.sh infra`가 위 명령을 모두 돌린다. `npx cdk diff`는 AWS 자격 증명이 있어야 한다.

## 폴더 구조

```text
infra/
├─ bin/autobridge.ts     CDK 앱 진입점 (buildApp 호출)
├─ lib/
│  ├─ app.ts             buildApp — 스택 12개 생성 · 의존 · 태그 · cdk-nag
│  ├─ config/            env.ts (리전 · 화면 주소 · 테이블 접두사 · 사이트 · 운영 목록 · 공통 환경 변수) · names.ts (이름 → ARN)
│  ├─ stacks/            bootstrap · network · data · compute · web · edge · iot · agent · pipeline · backend · ai-services · ops · props(공통 입력)
│  └─ constructs/        service.ts (Fargate 서비스 · 로그 그룹 · 이미지 태그)
├─ test/                 app.ts(공용 앱 · 도우미) · <스택>.test.ts · nag.test.ts(cdk-nag) · descriptions.test.ts(설명 칸 ASCII)
├─ edge/Caddyfile        입구 EC2의 Caddy 설정 (Edge 스택이 사용자 데이터로 넣음)
├─ e2e/smoke.sh          배포 직후 스모크 L0 · L1 · L2
├─ scripts/              validate_contracts.py · image-tags.sh · deploy-targets.sh
└─ setup/github.sh       GitHub 레포 · 팀 · 라벨 · 브랜치 규칙 · 환경 · 레포 변수 설정
```

## 문서

| 문서 | 내용 |
|---|---|
| [resources.md](resources.md) | 네트워크 · 입구 · 권한 · 파이프라인 · 경보 · 데이터 보존 |
| [interfaces.md](interfaces.md) | 앱에 제공하는 것(환경 변수 · 테이블 · 버킷 · IoT · 권한)과 앱에 기대하는 것(이미지 · 태그 · 스모크 엔드포인트) |
| [configuration.md](configuration.md) | 환경 변수 · SSM 파라미터 · Secrets Manager 비밀 · 레포 변수 · cdk 컨텍스트 · 다른 계정에 배포할 때 바꿀 값 |
| [deploy.md](deploy.md) | 처음 배포하는 순서 · Google OAuth |
| [ci-cd.md](ci-cd.md) | 워크플로 · 바뀐 폴더 판정 · 스모크 · 롤백 · 동결 · 수동 실행 · GitHub 역할 |
| [operations.md](operations.md) | 경보 · 로그 · 운영 값 · 수동 복구 · 정리 · 비용 · 보안 |

다른 부분: [backend](../backend/README.md) · [테이블 · 키](../backend/data-model.md) · [ai](../ai/README.md) · [frontend](../frontend/README.md) · [계약](../contracts/README.md)
