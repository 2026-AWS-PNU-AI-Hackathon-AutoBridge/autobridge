# 운영

배포된 뒤의 확인 · 변경 · 복구 · 정리 절차이다. 아래 명령은 관리자 AWS 자격 증명이 필요하다(리전 `ap-northeast-2`).

## 경보

경보 경로와 조건은 [resources.md](resources.md#경보)에 있다. 사람이 받을 알림은 SNS 주제 `autobridge-alerts`에 직접 구독을 추가한다(번호 · 주소를 레포에 두지 않음).

```bash
aws sns subscribe --topic-arn arn:aws:sns:ap-northeast-2:<계정>:autobridge-alerts --protocol email --notification-endpoint admin@example.com
```

| 경보 | 먼저 볼 곳 |
|---|---|
| `autobridge-pipeline-failed` | Step Functions `autobridge-pipeline` 실패 실행 · `/autobridge/pipeline` · 단계 Lambda 로그 |
| `autobridge-alert-failed` | SQS `autobridge-alert-failed`의 메시지(실패한 이벤트 원문) · `/autobridge/alert` |
| `autobridge-meter-pf-low` | CloudWatch 지표 `AutoBridge/Meter` |
| `autobridge-entry-recover` | 입구 EC2 상태 확인 · 복구 기록 |
| Budgets `autobridge-monthly` | Cost Explorer (태그 `project=autobridge`) |

## 로그

| 로그 그룹 | 무엇 |
|---|---|
| `/autobridge/backend` · `/autobridge/ai-api` · `/autobridge/edge` · `/autobridge/meter` | ECS 서비스 (스트림 접두사 = 서비스 이름) |
| `/autobridge/step-<단계>` · `/autobridge/alert` | 파이프라인 · 경보 Lambda (JSON) |
| `/autobridge/pipeline` | Step Functions 실행 기록 (ALL) |
| `/autobridge/iot-alarm-rule-errors` | IoT 경보 규칙이 Lambda를 부르지 못한 기록 |
| `/aws/bedrock-agentcore/runtimes/*` | AgentCore Runtime (AgentCore가 만듦) |

`/autobridge/*` 로그 그룹은 한 달 보존이고 스택과 함께 지워진다. X-Ray는 Step Functions · Lambda에만 켜고, 서비스 사이 요청은 `X-Request-Id`로 잇는다.

## 운영 값 바꾸기

로그인 허용 목록 · 가상 미터 설비는 SSM 파라미터이다([configuration.md](configuration.md#ssm-파라미터)). ECS 작업이 시작할 때 읽으므로 값을 바꾼 뒤 그 값을 받는 서비스를 새로 띄운다.

| 파라미터 | 새로 띄울 서비스 |
|---|---|
| `/autobridge/meter-devices` | `autobridge-backend` · `autobridge-meter` |
| `/autobridge/allowed-emails` · `/autobridge/allowed-domains` | `autobridge-backend` |

```bash
aws ssm put-parameter --name /autobridge/meter-devices --type String --overwrite --value 'dev_demo_meter_1,dev_demo_meter_2'
aws ecs update-service --cluster autobridge --service autobridge-backend --force-new-deployment
aws ecs update-service --cluster autobridge --service autobridge-meter --force-new-deployment
```

빈 목록은 `,`로 둔다. 허용 이메일 · 도메인이 모두 비면 관리자(`autobridge/admin-emails`)만 로그인한다.

## 비밀 바꾸기

비밀 목록은 [configuration.md](configuration.md#secrets-manager-비밀)에 있다. ECS 작업은 시작할 때 비밀을 읽으므로 값을 바꾸면 그 비밀을 읽는 서비스를 새로 띄운다.

| 비밀 | 바꾼 뒤 |
|---|---|
| `google-oauth` · `session-key` · `admin-emails` | backend 새로 띄우기 |
| `internal-token` | backend · ai-api · 게이트웨이를 함께 새로 띄우기 |
| `edge-secret` | backend 새로 띄우기 + 입구에서 `sudo systemctl restart caddy` |
| `origin-verify` | infra 배포(ALB 규칙 · CloudFront 원본 헤더에 값이 들어감) |

```bash
aws secretsmanager put-secret-value --secret-id autobridge/admin-emails --secret-string 'admin@example.com,ops@example.com'
aws ecs update-service --cluster autobridge --service autobridge-backend --force-new-deployment
```

## 입구 EC2

- 접속: `aws ssm start-session --target <EdgeInstanceId>` (SSH 없음).
- 보안 업데이트: 세션에서 `sudo dnf upgrade -y`. AMI는 인스턴스를 띄울 때만 고른다.
- Caddy 상태: `systemctl status caddy` · `journalctl -u caddy`.
- `infra/edge/Caddyfile`(주석 포함) · Caddy 버전 · CloudFront 주소가 바뀌면 다음 infra 배포가 인스턴스를 새로 만들고 인증서를 새로 받는다. Let's Encrypt는 같은 이름에 7일 5장까지이다.
- Elastic IP가 바뀌지 않으므로 DuckDNS 레코드는 다시 맞출 필요가 없다.

## 수동 복구

1. 앞서 정상이던 커밋이 있으면: Actions › ci › Run workflow — 문제 부분의 `component`, `ref`=그 커밋([ci-cd.md](ci-cd.md#수동-실행)).
2. 자동 롤백 기준(`deployed-ref`)이 없거나(첫 배포) 그 커밋에 CDK 앱이 없으면 자동 롤백을 하지 않는다. 관리자 자격으로 고친다.
   ```bash
   cd infra
   TAGS=(); while IFS= read -r l; do TAGS+=("$l"); done < <(bash scripts/image-tags.sh)
   npx cdk deploy <스택> --exclusively "${TAGS[@]}"
   ```
   앱 스택이 되돌릴 수 없는 상태면 `npx cdk destroy <스택>` 뒤 다시 배포한다. `AutoBridge-Data` · `AutoBridge-Bootstrap`은 지우지 않는다.
3. 실패 릴리스가 새로 만든 스택은 자동으로 지우지 않는다(데이터 보호). 롤백 이슈에 남은 스택 이름이 적히므로, 데이터를 확인 · 백업한 뒤 `npx cdk destroy <스택>`으로 지운다.

## 정리

서비스를 끝낼 때의 순서이다.

1. 레포 변수 `DEPLOY_FREEZE=true`로 자동 배포를 멈추고, 정기 시험을 끈다(`npx cdk deploy AutoBridge-Ops --exclusively -c autobridge:regressionSchedule=DISABLED`).
2. 남길 것을 내보낸다: 데이터 버킷 `profiles/` · 테이블 `autobridge_registry` 등.
3. CDK 밖에서 생긴 것을 지운다: IoT Thing `autobridge-{deviceId}`(backend가 만든 설비), AgentCore가 만든 로그 그룹.
4. `npx cdk destroy --all`. 테이블 · 데이터 버킷 · 입구 Elastic IP는 `RETAIN`이라 남는다.
   ```bash
   aws dynamodb update-table --table-name <테이블> --no-deletion-protection-enabled
   aws dynamodb delete-table --table-name <테이블>
   aws s3 rm s3://autobridge-aws-<계정> --recursive && aws s3 rb s3://autobridge-aws-<계정>
   aws ec2 release-address --allocation-id <EdgeEip 할당 ID>
   ```
5. 다음 날 Tag Editor(`project=autobridge`)와 Cost Explorer로 남은 것을 확인한다.

## 비용

하루 고정비 추정(서울 리전, 사용량 요금 제외):

| 항목 | 하루 |
|---|---|
| Fargate 4개 + ALB | 약 2.8달러 |
| 공인 IPv4 (작업 4 + ALB 2) | 약 0.7달러 |
| DynamoDB 쓰기 (telemetry 1초 × 설비 수) | 약 0.2~0.4달러 |
| 입구 EC2 t4g.nano + Elastic IP | 약 0.25달러 |
| 합계 | 약 4달러 + Bedrock · Textract · Lambda 사용량 |

비용을 줄이려고 NAT 게이트웨이 · WAF · Container Insights · ALB 접근 로그 · VPC 흐름 로그를 두지 않는다. Budgets `autobridge-monthly`가 월 50 · 100 · 150달러에서 알린다.

## 보안

- **응답 헤더**: CloudFront 응답 헤더 정책 `autobridge-security-headers`가 화면 · `/api` 모두에 CSP · HSTS(1년, 하위 도메인 포함) · `X-Content-Type-Options: nosniff` · `X-Frame-Options: DENY` · `Referrer-Policy: strict-origin-when-cross-origin` · `Permissions-Policy: camera=(), geolocation=(), microphone=(self)`를 붙인다. CSP는 [`infra/lib/stacks/web.ts`](../../infra/lib/stacks/web.ts) `contentSecurityPolicy` — 스크립트는 자기 출처만, 연결 · 그림은 자기 출처와 데이터 버킷(미리 서명 주소), `frame-ancestors 'none'`.
- **입구 외 접근 차단**: ALB는 CloudFront 원본 접두사 목록에서만 받고, `X-Origin-Verify`가 맞지 않으면 403이다. backend(aws 프로필)는 `/api/actuator/**` 밖의 요청에 `X-Edge-Secret`이 맞아야 받는다. 그래서 `*.cloudfront.net`으로 직접 들어와 입구를 우회할 수 없고, 비밀이 맞을 때만 `X-Client-IP`를 요청 수 제한 · 로그의 클라이언트 IP로 믿는다.
- **요청 수 제한**: WAF 대신 backend가 작업별 메모리 토큰 버킷으로 쓰기 · AI 호출 · 로그인을 제한하고 429 `RATE_LIMITED`를 준다(설정은 [backend 문서](../backend/README.md)). IP 단위 대량 공격(L7 DDoS)은 막지 못하므로, 필요하면 CloudFront에 AWS WAF 속도 기반 규칙을 붙인다.
- **로그인**: Google 계정 중 관리자(`autobridge/admin-emails`) · 허용 이메일 · 허용 도메인(SSM)에 있는 사람만 들어온다.
- **배포 권한**: GitHub Actions는 OIDC 역할만 쓰고 장기 키가 없다. 역할은 부분별 GitHub 환경의 토큰만 믿는다([ci-cd.md](ci-cd.md#github-역할)). IAM · 보안 그룹을 바꾸는 PR은 `security-change` 라벨이 필요하다.
- **CloudFront → ALB 구간은 HTTP이다.** ALB 주소(`*.elb.amazonaws.com`)에는 ACM 인증서를 붙일 수 없고, DuckDNS는 CNAME을 지원하지 않아 ALB용 도메인을 ACM으로 검증할 수 없다. 이 구간에서 세션 쿠키 · OAuth 코드 · 비밀 헤더가 암호화 없이 지나간다(AWS 망과 인터넷 사이). 바꿀 길:
  1. **CloudFront VPC 원본**: ALB를 내부용(private 서브넷)으로 옮기면 CloudFront → ALB가 AWS 내부망으로만 간다. VPC에 private 서브넷을 더하고, ALB · 대상 그룹을 새 이름으로 만든 뒤(스킴 변경은 교체, 대상 그룹은 ALB 하나에만 붙음) backend 서비스 · CloudFront 원본을 옮기고, 다음 배포에서 기존 ALB를 지우는 두 단계 배포가 필요하다.
  2. **CNAME을 지원하는 도메인**(Route 53 등)을 쓰면 ALB에 ACM 인증서 + 443 리스너를 두고 원본을 `HTTPS_ONLY`로 바꾼다.
