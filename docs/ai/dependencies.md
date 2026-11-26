# 의존하는 것 — backend · 저장소 · AWS

ai가 제대로 돌려면 다른 부분과 AWS가 갖춰 줘야 하는 것을 적는다. 테이블 칸 소유 · 상태 전이의 기준은 backend 문서의 `data-model.md`([../backend/README.md](../backend/README.md)에서 찾는다), 계약 일반은 [../contracts/README.md](../contracts/README.md), AWS 자원을 만드는 쪽은 [../infra/README.md](../infra/README.md)다.

## backend

ai는 backend의 HTTP API를 부르지 않는다. backend가 테이블 · S3 · Shadow에 채운 데이터를 읽고, backend가 ai-api와 상태 기계를 부른다.

### backend가 ai를 부르는 방식

| 무엇 | 기대하는 것 |
|---|---|
| 내부 API I1~I8 | `X-Internal-Token`을 붙이고, [api.md "시간 한도"](api.md#시간-한도)의 읽기 제한 안에서 기다린다. 비용이 드는 호출이라 자동 재시도하지 않는다 |
| 파이프라인 시작 | 작업 항목을 `queued`로 만든 뒤 Step Functions `autobridge-pipeline`을 PipelineInput으로 시작한다(로컬은 I7) |
| I3 대화 | 대화 작업을 `queued`로 만든 뒤 I3를 부르고, 답은 `autobridge_jobs`의 `status` · `result`로 읽는다 |
| 제어 | 승인 · 거절(`pending` 뒤 상태 변경) · 허용 목록 1차 검사 · 다시 읽은 값의 판단은 backend가 한다. 명령은 Shadow `command` desired로 준다 |

### backend가 채우는 데이터

| 어디 | ai가 읽는 칸 |
|---|---|
| `autobridge_jobs` (연동 · 고장 시험 작업) | `jobId` · `type`(`integration` · `fault_test`) · `status` · `createdAt` · `doc {docKey, fileName}` · `wanted`(요청 포인트 ID) · `device {vendor, model, kind, docVersion}`(선택) · `connection` · `deviceId`(고장 시험) |
| `autobridge_jobs` (대화 작업) | `jobId` · `status`(`queued`). 작업 대화면 `contextJobId` 작업의 `type` · `status` · `step` · `doc` · `request` · `reviewLeft` |
| `autobridge_job_points` | 검토 칸 `reviewStatus` · `reviewNote` · `editedChanges` (I4가 사람 수정으로 반영) |
| `autobridge_devices` | `deviceId` · `site`(GSI `bySite`) · `profileId` · `profileVersion` |
| S3 `uploads/{docKey}/source.{ext}` | 올린 매뉴얼 · 음성 원본 (`ext`는 `doc.fileName`의 확장자) |
| Shadow `config` · `command` · `twin` desired | [messages.md](messages.md) |

## DynamoDB 테이블

키 · GSI · TTL은 [../contracts/dynamodb-tables.json](../contracts/dynamodb-tables.json)이 원본이다. 코드의 테이블 이름 = `AUTOBRIDGE_TABLE_PREFIX` + 이름.

| 테이블 | ai가 하는 일 | 쓰는 실행 단위 |
|---|---|---|
| `autobridge_jobs` | AI 칸 UpdateItem: `status` · `step` · `progress` · `tokens` · `costUsd` · `repair` · `conflicts` · `result` · `error` · `draftKey` · `updatedAt` · `elapsedS`. 만들기는 backend | 단계 Lambda · ai-api(I3) |
| `autobridge_job_logs` | 만들기 (추가만, TTL 7일) | 단계 Lambda |
| `autobridge_job_points` | 만들기 · 매핑 칸 고치기. 검토 칸은 처음 `reviewStatus=pending`만 | 단계 Lambda |
| `autobridge_traces` | 만들기 — 수리 Span, 경보 처리 기록 (TTL 7일) | 수리 Runtime · 운영 Runtime · 경보 Lambda |
| `autobridge_diagnoses` | 만들기 — 운영 Agent · 코드 진단 | 운영 Runtime · 경보 Lambda · ai-api(I3) |
| `autobridge_control_requests` | 만들기(`pending`만). 상태 변경은 backend | 운영 Runtime |
| `autobridge_audit` | `proposed` · `blocked` 추가만 | 운영 Runtime |
| `autobridge_blocked` | 만들기 | 운영 Runtime |
| `autobridge_notifications` | 경보 · 제어 제안 알림 추가만 | 경보 Lambda · 운영 Runtime |
| `autobridge_registry` | 만들기 (I4 확정). 읽기는 Query · I5 · 정기 시험의 Scan | ai-api · 단계 Lambda |
| `autobridge_tests` | 측정 · 작업 시험 결과 · 시험 보고서 | 단계 Lambda · `poe measure --write` |
| `autobridge_regression` | 만들기 (정기 시험, TTL 30일) | 단계 Lambda |
| `autobridge_telemetry` | 로컬 모드에서만 게이트웨이가 만들기 (운영은 IoT 규칙). 운영 Agent · 경보 진단이 읽기 | 게이트웨이 · 운영 Runtime |
| `autobridge_devices` | 읽기만 | 게이트웨이 · 가상 미터(`*` 모드) · 운영 Runtime |

쓰기 규칙(조건식 · 전이표)은 [architecture.md 4절](architecture.md#4-dynamodb-쓰기-규칙).

## S3

| 경로 | ai가 하는 일 |
|---|---|
| `uploads/{docKey}/source.{ext}` | 읽기 (Inspect · I1 · I2) |
| `pages/{docKey}/p{n}.png` · `p{n}.txt` | 쓰기 (Inspect), 읽기 (I4 · Agent) |
| `jobs/{jobId}/extract.json` · `profile.draft.json` | 읽기 · 쓰기 (단계 Lambda · Runtime 결과 반영) |
| `profiles/{profileId}/v{n}/profile.json` | 쓰기 (I4), 읽기 (게이트웨이 · I6 · 정기 시험 · 운영 Agent) |
| `diagnoses/{deviceId}/{ts}.png` | 쓰기 (운영 Agent) |

`extract.json`의 동시 쓰기는 ETag 조건부 쓰기(`If-Match`)에, 확정본은 `If-None-Match: *`에 기댄다. S3 호환 저장소를 쓸 때도 이 두 조건부 쓰기를 지원해야 한다.

## IoT Core

| 항목 | 이름 · 규칙 |
|---|---|
| Thing | `autobridge-{deviceId}` (설비마다, backend가 만듦) |
| named Shadow | `config` · `command` · `twin` |
| Telemetry 주제 | `autobridge/{site}/{deviceId}/telemetry` (QoS 0) |
| 규칙 | `autobridge_telemetry_rule` → `autobridge_telemetry`(`ttl` = `tsMs`/1000 + 86400), `autobridge_alarm_rule`(경보 비트 또는 `out_of_range`) → `autobridge-alert` Lambda |
| 접속 | MQTT over WebSocket + SigV4(인증서 없이 Fargate 작업 역할). client ID `autobridge-edge` · `autobridge-meter`가 겹치지 않도록 서비스는 옛 작업이 내려간 뒤 새 작업이 뜬다 |
| 데이터 끝점 | `AUTOBRIDGE_IOT_ENDPOINT` |

## 모델 · AI 서비스

| 서비스 | 쓰는 곳 | 기대하는 것 |
|---|---|---|
| Bedrock Converse | 읽기 · 표준화 · I1 · I3 작업 대화 · 장치 식별 · 수리 · 운영 Agent | [configuration.md](configuration.md#configmodelsyaml)의 추론 프로필(`global.anthropic.claude-haiku-5-5` · `global.anthropic.claude-sonnet-5-5`)이 리전에서 열려 있음. 구조화 출력(json_schema)과 문서(PDF) 입력 지원 |
| AgentCore Runtime | 수리 · 운영 Agent | Runtime `autobridge_repair` · `autobridge_ops`가 `runtime` 이미지(arm64)로 떠 있고, ARN이 `AUTOBRIDGE_*_RUNTIME_ARN`에 들어감 |
| AgentCore Code Interpreter | 운영 Agent `run_analysis` | 시스템 Code Interpreter 세션(300초). 로컬은 Docker로 대신 |
| Amazon Transcribe | I2 | ko-KR 받아쓰기 작업 |

## IAM 권한

infra(CDK)가 실행 단위마다 역할을 만든다. ai 코드가 기대하는 권한은 아래와 같다(자원은 `autobridge_*` 테이블 · 데이터 버킷 · `autobridge-*` Thing 등 이름 접두사로 좁힌다).

| 실행 단위 | 권한 |
|---|---|
| ai-api 작업 역할 · 단계 Lambda · 경보 Lambda | `bedrock:InvokeModel*`(추론 프로필 · 기반 모델), 버킷 `s3:GetObject` · `PutObject` · `ListBucket`, 테이블 `GetItem` · `PutItem` · `UpdateItem` · `DeleteItem` · `Query` · `BatchGetItem` · `BatchWriteItem`, `autobridge_registry` `Scan`, `transcribe:StartTranscriptionJob` · `GetTranscriptionJob` · `DeleteTranscriptionJob`(I2가 끝난 작업을 지움), `bedrock-agentcore:InvokeAgentRuntime`(`runtime/autobridge_*`). 경보 Lambda는 `sns:Publish`(`autobridge-alerts`)도 |
| 수리 Runtime 역할 | Bedrock 호출, 테이블 `GetItem` · `Query` · `BatchGetItem`, `autobridge_traces` `PutItem`, `pages/*` `GetObject` |
| 운영 Runtime 역할 | Bedrock 호출, Code Interpreter 세션(`Start` · `Invoke` · `Stop` · `Get`), 테이블 읽기, `autobridge_diagnoses` · `control_requests` · `audit` · `blocked` · `traces` · `notifications` `PutItem`, `profiles/*` · `pages/*` `GetObject`, `diagnoses/*` `PutObject`. Shadow 쓰기 권한은 없다 |
| 게이트웨이 작업 역할 | `iot:Connect`(client `autobridge-edge`), Telemetry 주제 · named Shadow 주제 `Publish` · `Receive` · `Subscribe`, `profiles/*` `GetObject`, `autobridge_devices/index/bySite` `Query` |
| 가상 미터 작업 역할 | `iot:Connect`(client `autobridge-meter`), `twin` Shadow 주제 `Publish` · `Receive` · `Subscribe` |

## 그 밖

| 무엇 | 기대하는 것 |
|---|---|
| Secrets Manager | 내부 토큰 — ai-api · 게이트웨이에 `AUTOBRIDGE_INTERNAL_TOKEN`으로 주입 |
| SSM 파라미터 | 가상 미터가 따라갈 설비 목록 → `AUTOBRIDGE_METER_DEVICES` |
| Step Functions | [pipeline.md](pipeline.md)의 상태 · 입력 합치기 · Catch → Fail 입력 모양 |
| EventBridge Scheduler | 정기 시험 입력 `{"entry": "regression", …}` |
| CloudWatch 경보 → SNS `autobridge-alerts` | 설비 경보면 차원 `deviceId`, 지표 이름 `pf` · `freq` · `freqHz` · `thd` |
| ECS Service Connect | `ai-api:8000` · `edge-gateway:8090` · `virtual-meter:5020` 이름 |
| 경보 Lambda 비동기 재시도 | 2번 (줄이면 Agent 진단 재시도가 줄어든다) |
