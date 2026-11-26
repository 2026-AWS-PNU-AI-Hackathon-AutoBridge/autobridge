# 자원 상세

스택별 자원의 설정과 그렇게 둔 이유이다. 스택 목록은 [README.md](README.md#스택), 운영 작업은 [operations.md](operations.md)에 있다.

## 네트워크

[`infra/lib/stacks/network.ts`](../../infra/lib/stacks/network.ts)

- VPC `autobridge`: 퍼블릭 서브넷 2개(`ap-northeast-2a` · `ap-northeast-2c`, /24), NAT 없음. Fargate 작업은 공인 IP를 받아 ECR · AWS API에 직접 나간다. 파이프라인 Lambda는 VPC 밖이다.
- 무료 게이트웨이 엔드포인트(S3 · DynamoDB)만 둔다.
- AZ와 CloudFront 원본 쪽 관리형 접두사 목록(`pl-22a6434b`, 서울 리전)은 코드에 고정해 합성 때 조회하지 않는다.

| 보안 그룹 | 인바운드 | 아웃바운드 |
|---|---|---|
| `autobridge-alb` | CloudFront 원본 접두사 목록 TCP 80 | backend 8080 |
| `autobridge-backend` | alb 8080 | 443 · ai-api 8000 |
| `autobridge-ai-api` | backend 8000 | 443 · edge 8090 |
| `autobridge-edge` (게이트웨이 작업) | ai-api 8090 (장치 식별 `/identify`) | 443 · meter 5020 · VPC 안 TCP 502 · 5020 (장치 식별) |
| `autobridge-meter` | edge 5020 | 443 |
| `autobridge-entry` (입구 EC2, Edge 스택) | 0.0.0.0/0 TCP 80 · 443 (SSH 없음) | 443 |

보안 그룹 규칙 · 자원 설명 칸은 ASCII만 쓴다. 한글은 배포 때에야 거부되거나 `????`로 저장되므로 [`infra/test/descriptions.test.ts`](../../infra/test/descriptions.test.ts)가 합성 단계에서 막는다.

Service Connect 이름 공간 `autobridge`:

| 이름:포트 | 서비스 | 부르는 쪽 |
|---|---|---|
| `ai-api:8000` | `autobridge-ai-api` | backend |
| `edge-gateway:8090` | `autobridge-edge` | ai-api (장치 식별) |
| `virtual-meter:5020` | `autobridge-meter` | 게이트웨이(Modbus) |

## 입구 · 도메인

[`infra/lib/stacks/edge.ts`](../../infra/lib/stacks/edge.ts) · [`infra/edge/Caddyfile`](../../infra/edge/Caddyfile)

DuckDNS는 A · AAAA · TXT 레코드만 지원해 CloudFront에 별칭을 걸 수 없다. 그래서 고정 IP를 가진 입구를 둔다.

```text
브라우저 ─HTTPS→ Caddy(EC2, Elastic IP) ─HTTPS→ CloudFront ─┬─ /      → S3 웹 버킷(OAC)
                                                              └─ /api/* → ALB ─HTTP→ backend
```

- **Caddy**: Let's Encrypt 인증서를 HTTP-01로 자동 발급 · 갱신하고 80을 443으로 보낸다. Caddy 바이너리는 버전 · sha256을 `edge.ts`의 `CADDY`에 고정한다.
- Caddy가 붙이는 헤더: `Host`(CloudFront 주소) · `X-Client-IP`(실제 접속 IP, 클라이언트 값을 덮어씀) · `X-Edge-Secret`(Secrets Manager `autobridge/edge-secret`, 서비스가 시작할 때 읽고 디스크에 두지 않음).
- 사용자 데이터가 바뀌면(Caddyfile 내용 · Caddy 버전 · CloudFront 주소) 인스턴스를 새로 만들고 인증서도 새로 받는다. Let's Encrypt는 같은 이름에 7일 5장까지라 이 값들은 자주 바꾸지 않는다. Caddyfile은 주석까지 사용자 데이터에 들어간다.
- 새 인스턴스는 도메인이 자기 공인 IP를 가리킬 때까지 최대 5분 기다린 뒤 Caddy를 띄운다.
- AMI는 인스턴스를 띄울 때 고른다(`resolve:ssm:` Amazon Linux 2023 arm64). 새 AMI가 나와도 교체되지 않으므로 보안 업데이트는 Session Manager로 `sudo dnf upgrade -y`를 실행한다.
- 접속은 SSM Session Manager로만 한다(스택 출력 `EdgeInstanceId`). IMDSv2 필수, 디스크 8GB gp3 암호화.
- `StatusCheckFailed_System`이 2분 연속이면 경보 `autobridge-entry-recover`가 같은 인스턴스로 복구한다(같은 Elastic IP · 디스크 · 인증서).
- Elastic IP는 Bootstrap 스택에 있고(`RETAIN`), Edge 스택은 연결만 한다. 스택을 다시 만들어도 주소가 바뀌지 않는다.

### CloudFront · ALB

[`infra/lib/stacks/web.ts`](../../infra/lib/stacks/web.ts) · [`infra/lib/stacks/compute.ts`](../../infra/lib/stacks/compute.ts)

- 기본 동작(`/`): 웹 버킷(OAC), 뷰어 HTTPS로 리디렉트, 확장자 없는 경로는 CloudFront Function `autobridge-web-rewrite`가 `/index.html`로 바꾼다(화면 라우팅).
- `/api/*`: 원본 ALB(HTTP 80, 읽기 한도 60초), 캐시 끔, 모든 메서드, 뷰어 헤더 전체 전달(`ALL_VIEWER_AND_CLOUDFRONT_2022`), 함수 없음. CloudFront가 `X-Origin-Verify`(Secrets Manager `autobridge/origin-verify`)를 붙인다.
- 응답 헤더 정책 `autobridge-security-headers`를 두 동작 모두에 붙인다([operations.md](operations.md#보안)).
- ALB `autobridge`: 리스너 80의 기본 동작은 403, `X-Origin-Verify`가 맞을 때만 대상 그룹 `autobridge-backend`(IP 대상, 8080)로 보낸다. 상태 확인 `/api/actuator/health/liveness`(200), 등록 해제 지연 30초, 잘못된 헤더 필드 버림.
- 데이터 버킷 CORS는 `PUBLIC_URL` · `http://localhost:3000`의 PUT · GET만 허용하고 `ETag`를 노출한다.

## 권한

모든 역할은 이름 접두사(`autobridge_*` 테이블 · `autobridge-*` Thing · 데이터 버킷 경로)로 범위를 좁힌다.

| 역할 | 허용 |
|---|---|
| backend 작업 | DynamoDB Get · Put · Update · Delete · Query(`autobridge_*`와 인덱스), Scan(`autobridge_registry` · `autobridge_devices`만) · S3 Get · Put(버킷 안 객체) · ListBucket(접두사 `uploads/` · `pages/` · `profiles/` · `jobs/` 조건) · `states:StartExecution`(`autobridge-pipeline`) · IoT CreateThing · GetThingShadow · UpdateThingShadow(`thing/autobridge-*`) |
| ai-api 작업 · 파이프라인 Lambda | Bedrock InvokeModel(·WithResponseStream) · S3 Get · Put · ListBucket · DynamoDB Get · Put · Update · Delete · Query · BatchGet · BatchWrite, Scan(`autobridge_registry`만) · Textract · Transcribe(Start · Get · Delete — 받아쓰기가 끝나면 작업을 지움) · AgentCore InvokeAgentRuntime(`runtime/autobridge_*`) |
| 경보 Lambda (`autobridge-alert`) | 위와 같음 + `sns:Publish`(`autobridge-alerts`) |
| 게이트웨이 작업 (edge) | IoT Connect(`client/autobridge-edge`) · Publish(`autobridge/main/*` 주제와 named Shadow `config` · `command` · `twin`) · Receive · Subscribe(같은 Shadow) · S3 GetObject(`profiles/*`) · DynamoDB Query(`autobridge_devices` 인덱스 `bySite`) · PutMetricData(namespace `AutoBridge/Meter`) |
| 가상 미터 작업 (meter) | IoT Connect(`client/autobridge-meter`) · `twin` Shadow 주제만 |
| AgentCore 실행 (Runtime마다) | ECR pull · 로그 · X-Ray · Bedrock · Code Interpreter · Memory · DynamoDB 읽기(Get · Query · BatchGet) · 자기 테이블 PutItem(수리: `autobridge_traces` / 운영: `autobridge_diagnoses` · `autobridge_control_requests` · `autobridge_audit` · `autobridge_blocked` · `autobridge_traces` · `autobridge_notifications`) · S3 읽기(수리: `pages/*` / 운영: `profiles/*` · `pages/*`) · 쓰기(운영: `diagnoses/*`). **IoT · Shadow 권한 없음** |
| ECS 실행 역할 (서비스마다) | ECR pull · 로그 · 그 서비스가 쓰는 비밀 · SSM 파라미터 읽기(전체 ARN) |
| IoT 규칙 | 텔레메트리 `autobridge-iot-telemetry-rule`: `autobridge_telemetry` PutItem / 경보 `autobridge-iot-alarm-rule`: 규칙 오류 로그 쓰기 |
| 입구 EC2 | `AmazonSSMManagedInstanceCore` · `autobridge/edge-secret` 읽기 |
| Scheduler `autobridge-scheduler` | `states:StartExecution`(`autobridge-pipeline`) |
| GitHub Actions 6개 | [ci-cd.md](ci-cd.md#github-역할) |

없는 S3 키는 권한에 따라 403 또는 404로 오므로 backend는 ListObjectsV2로 확인한다. 그래서 backend의 ListBucket은 실제로 나열하는 접두사로만 연다.

## ECS 서비스

[`infra/lib/constructs/service.ts`](../../infra/lib/constructs/service.ts) · [`backend.ts`](../../infra/lib/stacks/backend.ts) · [`ai-services.ts`](../../infra/lib/stacks/ai-services.ts)

| 서비스 | 이미지 | CPU · 메모리 | 포트 | 배포 비율(최소/최대 %) | 기타 |
|---|---|---|---|---|---|
| `autobridge-backend` | `autobridge-backend` | 512 · 1024 | 8080 | 100/200 | ALB 대상, 상태 확인 유예 120초, stopTimeout 40초 |
| `autobridge-ai-api` | `autobridge-ai-api` | 512 · 1024 | 8000 | 100/200 | 컨테이너 상태 확인 `GET /health`(python) |
| `autobridge-edge` | `autobridge-edge` | 256 · 512 | 8090 | 0/100 | MQTT client ID가 겹치지 않게 이전 작업이 내려간 뒤 뜸 |
| `autobridge-meter` | `autobridge-meter` | 256 · 512 | 5020 | 0/100 | 같은 이유 |

모두 Fargate x86_64 · 작업 1개 · 퍼블릭 IP · 배포 회로 차단기(rollback) · 로그 그룹 `/autobridge/<이름>`(한 달)이다.

## 파이프라인

[`infra/lib/stacks/pipeline.ts`](../../infra/lib/stacks/pipeline.ts). 단계 · 입출력 메시지는 [계약](../contracts/README.md)을 따른다.

Lambda 10개는 모두 `autobridge-steps` 이미지(x86_64)이고 명령만 다르다: `autobridge-step-<단계>` → `autobridge_ai.pipeline.handlers.<단계>`, `autobridge-alert` → `autobridge_ai.pipeline.handlers.alert`. 각 함수는 `currentVersion`과 별칭 `live`를 가지며, 이미지 태그가 바뀌면 새 버전이 생기고 `live`가 옮겨 간다.

```text
Entry ─ entry=regression ─→ Regression(twintest Lambda) → 성공
      ├ entry=twin_test ──→ TwinTest
      └ 그 밖(full) ──────→ Inspect → ParsePages(Map, 동시 4) → Standardize → Validate → Generate → TwinTest
TwinTest → Passed? ─ passed=true ──────────────────────────→ Finish
                    ├ attempt < 3 이고 시작 뒤 45분 안 ──→ Repair → Validate
                    └ 그 밖 ─────────────────────────────→ NeedsHuman(finish Lambda)
작업 단계의 오류 · 시간 초과 → Catch → Fail Lambda(작업을 failed로, 2번 재시도) → 실행 실패
```

- 상태 머신은 JSONata로 쓴다. 각 단계는 상태(PipelineInput)를 받고, 돌려준 StepOutput을 상태에 더한다.
- 단계 Lambda 한도 600초, `parse` · `standardize`는 900초(남은 쪽 묶음을 이어 읽음), 메모리 1024MB(`parse`만 2048MB). 경보 Lambda 한도 240초. ai의 쪽 묶음 점유 만료(`CLAIM_S`)는 900초보다 길어야 끝나기 직전 호출의 묶음을 다른 호출이 다시 읽지 않는다. 이 값들(`STEP_TIMEOUT_S` · `LONG_TIMEOUT_S` · `LONG_STEPS` · `MAX_ATTEMPT`)은 `pipeline.ts`에 한 줄 선언으로 두고, ai 계약 시험이 그 줄을 읽어 ai 상수와 맞는지 확인한다.
- 실행 한도는 120분이다. 45분이 지나면 수리를 더 시작하지 않고, 그 뒤 수리 한 바퀴와 finish가 끝날 시간을 한도에 남겨 둔다. 한도에 걸리면 Catch가 없어 작업이 running으로 남기 때문이다.
- Step Functions 재시도는 작업 단계에서 Lambda 서비스 오류에만 1번이다(Bedrock 재시도는 ai 코드 안). Fail 단계만 실패 기록이 일시 오류로 빠지지 않게 모든 오류(`States.ALL`)에 2번 재시도한다.
- 정기 시험(`entry=regression`)은 작업이 없으므로 작업 단계 · Fail Lambda를 거치지 않는다. 실패하면 실행이 실패로 끝나 `pipeline-failed` 경보가 울린다.
- 로그: Lambda는 JSON 형식(애플리케이션 INFO · 시스템 WARN), 상태 머신은 `/autobridge/pipeline`에 ALL. X-Ray는 Step Functions · Lambda에 켠다.

## 경보

[`infra/lib/stacks/ops.ts`](../../infra/lib/stacks/ops.ts)

```text
Telemetry(경보 비트 pf · freq · thd 또는 status=out_of_range) → IoT 규칙 autobridge_alarm_rule ─┐
CloudWatch 경보 · Budgets → SNS autobridge-alerts ──────────────────────────────────────────────┴→ autobridge-alert:live
                                                     └→ 사람 구독(SMS · 메일, 콘솔에서 추가)
```

- 경보 Lambda는 IoT 규칙이 넘긴 Telemetry 그대로와 SNS 이벤트(`Records[].Sns`) 두 모양을 받는다.
- 비동기 호출이 2번 재시도 뒤에도 실패하면 SQS `autobridge-alert-failed`(14일 보관)에 남는다. IoT가 Lambda를 부르지 못한 경우는 로그 그룹 `/autobridge/iot-alarm-rule-errors`에 남는다.

| CloudWatch 경보 | 조건 |
|---|---|
| `autobridge-meter-pf-low` | `AutoBridge/Meter` 지표 `pf`의 1분 최저 < 0.90 |
| `autobridge-pipeline-failed` | `autobridge-pipeline` 5분 실행 실패 ≥ 1 |
| `autobridge-alert-failed` | `autobridge-alert-failed` 큐에 보이는 메시지 ≥ 1 |
| `autobridge-entry-recover` (Edge 스택) | 입구 EC2 시스템 상태 확인 실패 2분 → EC2 복구 (SNS로 보내지 않음) |

데이터가 없으면 정상으로 본다. CloudWatch 경보에는 설비 차원이 없어 경보 Lambda가 운영 알림 하나만 남기고, 설비별 알림 · 진단은 IoT 규칙 경로가 맡는다. 지금 게이트웨이는 `AutoBridge/Meter` 지표를 보내지 않으므로 `meter-pf-low`는 지표가 생길 때까지 울리지 않는다(게이트웨이 역할에 PutMetricData 권한은 있음).

- Budgets `autobridge-monthly`: 월 실제 비용(크레딧 · 환불 제외)이 50 · 100 · 150달러를 넘으면 SNS로 알린다.
- Scheduler `autobridge-regression`: 매일 03:00(Asia/Seoul) `{"jobId": "regression-<실행 ID>", "entry": "regression", "fault": null, "deviceId": null}`로 파이프라인을 시작한다.

## 데이터 보존

| 자원 | 스택을 지우면 | 기타 |
|---|---|---|
| DynamoDB 테이블 | 남음(`RETAIN`) | 삭제 보호 · PITR · 온디맨드 |
| 데이터 버킷 `autobridge-aws-{account}` | 남음(`RETAIN`) | 퍼블릭 차단 · SSE-S3 · SSL 강제 |
| 입구 Elastic IP | 남음(`RETAIN`) | |
| Secrets Manager 비밀 | 지워짐 | 사람이 넣은 값도 함께 사라짐 |
| 웹 버킷 · 로그 그룹 · ECR | 지워짐(객체 · 이미지 포함) | 다시 만들 수 있는 것 |
