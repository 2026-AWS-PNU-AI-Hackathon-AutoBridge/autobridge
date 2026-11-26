# Agent 대화 · 진단 · 제어 요청 · 알림 (E1~E6)

운영 Agent(AI)에게 질문하고(E1), 설비 진단을 받고(E2 · E6), Agent가 제안한 제어 명령을 사람이 승인해야만 설비에 쓰는(E3 · E4) 흐름이다. 알림(E5)도 여기서 다룬다. 경보 확인 E7은 [devices.md](devices.md). 요청 · 응답 칸은 [api.md](../api.md#e-agent--진단--제어). Agent · 게이트웨이 동작은 ai 쪽이다 — [../../ai/README.md](../../ai/README.md).

## 원칙

- AI는 장비에 쓰기 권한이 없다. 쓰기는 **사람 승인 → backend → command Shadow → 게이트웨이** 한 길뿐이고, 모든 단계가 감사 기록(`autobridge_audit`)에 남는다.
- 한 설비의 command Shadow에는 진행 중인 명령이 하나뿐이다.
- 모든 상태 변경은 이전 상태를 조건으로 쓴다. 조건이 실패한 쪽은 감사 기록을 남기지 않으므로 동시 요청에서도 결과 기록은 한 번이다.

## 용어

| 용어 | 뜻 |
|---|---|
| 허용 목록 · 차단 목록 | 아래 [허용 목록 · 차단 목록](#허용-목록--차단-목록) |
| 가상 미터 | `AUTOBRIDGE_METER_DEVICES`에 있는 설비. E4는 이 설비에만 쓴다 |
| readback | 쓰고 나서 게이트웨이가 다시 읽은 값. 지금은 `{"maxDemandW": 0}`이면 일치 |

## 허용 목록 · 차단 목록

기준 구현은 backend `control/AllowList`다. 게이트웨이(ai)도 같은 규칙으로 한 번 더 막는다. 두 구현이 같은 판정을 내는지는 공용 판정 사례 [`../../contracts/control-allowlist.cases.json`](../../contracts/control-allowlist.cases.json)로 시험한다 — backend `AllowListTest`가 이 파일을 읽고, ai 게이트웨이 시험도 같은 파일을 써야 한다. 규칙을 바꾸면 이 파일에 사례를 먼저 더한다.

| 규칙 | 내용 |
|---|---|
| 명령 모양 | `fc = 5`(코일 쓰기), `value = 65280`(켜기), `address` · `register`가 둘 다 있어야 한다 |
| 지원하는 칸 | 코일 주소 1100(MAX DEMAND W RESET, 최대 수요전력 초기화) 하나뿐이다. 다시 읽어(`maxDemandW`) 결과를 확인할 수 있는 쓰기만 받는다 |
| 허용 | 설비 확정 프로파일에 `access = write`이고 `source.fc = 5`이며 `address` · `register`가 요청과 같은 포인트가 있어야 한다 |
| 차단 | 허용에 맞아도, 요청 이름 · 포인트 ID · 이름 · 근거 글에 `WH RESET`(대소문자 · 밑줄 · 여러 공백 무시)이 있거나 포인트 주소가 0(Wh RESET 코일)이면 막는다 |
| 결과 | 하나라도 어긋나면 E4가 403 `COMMAND_NOT_ALLOWED` (상태 그대로) |

## E1 · E6 · E2 · E5

| API | 흐름 |
|---|---|
| E1 | `prompt` 검사 → `chat` 작업(queued) PutItem → ai-api I3 `{jobId, prompt, contextJobId, deviceId, screen}`(3초) → 202 + Location |
| E6 | `prompt` 검사(500자) → 설비 확인 → `diagnosis` 작업(queued) PutItem → ai-api I3 `{…, screen: "diagnosis", mode: "diagnosis"}` → 202 |
| E2 | 설비 확인 → `autobridge_diagnoses` 최신 1건 → `chartKey`가 있으면 10분 서명 주소 `chartUrl` → `causes` · `recommendations` 빈 칸 채움 → 계약 칸만 응답(`chartKey` · `ttl` 등 저장 칸은 빠짐) |
| E5 | `autobridge_notifications` 사이트 최근 50건 → 계약 칸만 응답(`site` · `sk` · `ttl`은 빠짐) |

- I3 시작이 실패하면 `job/JobLauncher`가 작업을 `queued` → `failed`로 바꾸고 `error`에 502 Problem(`UPSTREAM_AI_FAILED`)을 남긴 뒤 오류를 그대로 낸다. 응답은 [ai-api 오류 규칙](../conventions.md#ai-api에서-넘어오는-오류)을 따른다(보통 502, 3초 초과는 504).
- 대화 답 · 진단 리포트는 AI가 `autobridge_jobs`(`result` · `status`) · `autobridge_diagnoses`에 쓴다. 대화 답은 A5 `result`(`ChatResult`)로 본다([api.md A5](../api.md#a5-작업-진행--결과)). E6 작업이 끝나면 E2가 새 리포트를 준다.

## E4 결정

### approve

```text
1 상태가 pending(또는 Shadow 쓰기 실패로 approved에 멈춘 것)이 아니면 409 CONFLICT
2 가상 미터가 아니면 403 COMMAND_NOT_ALLOWED
3 설비 확인(없으면 404). 마지막 telemetry가 없거나 15초 넘었으면 409 DEVICE_OFFLINE
4 확정 프로파일 profiles/{profileId}/v{version}/profile.json으로 허용 · 차단 목록 재검사 (control/AllowList)
  실패하면 403 COMMAND_NOT_ALLOWED (상태 pending 그대로, 감사 기록 없음)
5 설비별 잠금 안에서:
  a command Shadow desired의 다른 요청이 DB에서 아직 approved · executing이면 409 CONFLICT
  b pending → approved (decidedBy = 세션 사용자) + 감사 approved
    approved에 멈춘 요청은 updatedAt이 30초 지났을 때만
    status = approved AND updatedAt = 읽은 값 조건으로 실행권을 잡음 (아직이면 409)
  c command Shadow desired {requestId, command{name, register, address, fc, value}}
  d status = approved AND updatedAt = b에서 쓴 값 조건으로 executing + 감사 executing
6 200 {accepted: true, status: "executing"} → 알림 control_approved
```

- 5a: reported가 이미 왔어도 E3이 앞 요청의 `done` · `failed`와 readback을 저장하기 전이면 막는다. 앞 명령이 전달되기 전이나 결과가 저장되기 전에 desired · reported를 덮어쓰지 않으려는 것이다.
- 서로 다른 멱등 키의 승인이 동시에 와도 `pending → approved` 또는 approved 재개(updatedAt 조건) 중 하나만 이기므로 Shadow 쓰기는 요청당 한 번이다.

### reject · execute

| decision | 동작 |
|---|---|
| `reject` | `status = pending` 조건으로 `rejected`(decidedBy) + 감사 `rejected`(detail = note) → 알림 `control_rejected` |
| `execute` | `pending`이면 상태를 바꾸지 않고 감사 `denied_without_approval`("승인 없이 실행 시도[ — note]")을 남긴 뒤 403 `NOT_APPROVED`. `pending`이 아니면 409 |

E4는 멱등 키 필수다. 같은 키로 다시 보내면 첫 응답(403 포함)을 그대로 돌려주므로 무단 시도 감사 기록도 한 번이다.

## E3 목록 · 결과 확인

`deviceId`가 있으면 그 설비, 없으면 사이트의 모든 설비(GSI `bySite`)의 요청을 GSI `byDevice`로 최신순 읽어 최근 50개를 고른다. `executing`인 요청은 command Shadow reported를 읽어 확인한다(`control/ShadowCommandReconciler`).

| reported | 다음 상태 | 감사 기록 (actor) |
|---|---|---|
| 같은 `requestId` · `result: written` · `readback.maxDemandW = 0` | `done` (readback 저장) | `written` · `readback_ok` (gateway), `readback_ok`의 `detail` = readback JSON 글 `{"maxDemandW":0}` |
| 같은 `requestId` · `written` · 값이 다름 | `failed` (readback 저장) | `written` · `readback_mismatch` (gateway), `detail` = readback JSON 글 |
| 같은 `requestId` · `result: failed` | `failed` (readback 저장) | `failed` (gateway), `detail` = readback JSON 글 또는 null |
| 아직 없음 · `executing`이 된 지 30초 넘음 | `failed` | `failed` "30초 동안 게이트웨이 응답 없음" (backend) |
| Shadow 읽기 실패 | 그대로 | 다음 조회에서 다시 확인 |

그 뒤 `status` 파라미터로 거르고(확인한 뒤의 상태 기준), 요청마다 감사 기록(오래된 순) · `deviceName` · `floor` · `expiresAt` · `version`을 붙이고, 사이트의 차단된 요청 최근 50건을 `blocked`로 준다.

다시 읽은 값이 다르면 `failed`로 끝나고 자동 재시도는 없다(사람 확인).

## 저장

| 저장소 | backend가 하는 일 |
|---|---|
| `autobridge_jobs` | E1 · E6 작업 만들기(`chat` · `diagnosis`), 시작 실패 시 `failed` |
| `autobridge_control_requests` | 읽기, `status` · `decidedBy` · `readback` · `updatedAt` · `version`만 UpdateItem(`ReturnValues ALL_NEW`). 만들기는 AI |
| `autobridge_audit` | `approved` · `rejected` · `denied_without_approval` · `executing` · `written` · `readback_ok` · `readback_mismatch` · `failed` 추가만. `sk = {ts}#{seq 4자리}`, `attribute_not_exists(sk)` 조건이라 같은 시각이면 seq를 올린다. `detail`은 글(note · 안내 문장 · readback JSON 글) |
| `autobridge_notifications` | E4 뒤 `control_approved` · `control_rejected` 1건(`sk = {ts}#{notificationId}`, TTL 7일). 실패해도 결정은 그대로(로그만) |
| `autobridge_blocked` · `autobridge_diagnoses` | 읽기만 (AI가 씀) |
| `autobridge_devices` · `autobridge_telemetry` | 읽기 (설비 목록 · 프로파일 · lastSeen) |
| IoT `command` Shadow | E4 desired 쓰기 · E3 reported 읽기 |

시각 칸(감사 `ts` · 제어 요청 `updatedAt` · 알림 `ts`)은 AI와 같은 UTC 마이크로초 형식(`2026-11-21T05:30:00.000000Z`)이라 글자순 = 시간순이다. 상태 전이 표는 [data-model.md](../data-model.md#6-제어-요청-상태-전이-autobridge_control_requestsstatus).

## 실패

| 상황 | 응답 |
|---|---|
| `decision`이 approve · reject · execute가 아님, `note` 500자 초과 | 400 `VALIDATION_FAILED` |
| 요청 · 설비 없음 | 404 `NOT_FOUND` |
| `pending`에 `execute` | 403 `NOT_APPROVED` (상태 그대로 · 감사 기록) |
| 가상 미터가 아님 · 허용 목록 밖 · 차단 목록 · 프로파일 없음 | 403 `COMMAND_NOT_ALLOWED` (상태 그대로) |
| 설비 마지막 telemetry 15초 초과 | 409 `DEVICE_OFFLINE` |
| 끝난 요청에 결정 · 동시 결정에서 짐 · 멈춘 승인을 30초 안에 재개 | 409 `CONFLICT` |
| 같은 설비의 다른 명령이 진행 중 · 결과가 아직 E3에 저장 안 됨 | 409 `CONFLICT` (상태 pending 그대로, E3 조회 뒤 다시 승인) |
| Shadow 쓰기 실패 | 500 `INTERNAL`, 요청은 `approved`에 남음 → 30초 뒤 다시 승인하면 Shadow 쓰기부터 이어 감 |
| E2 진단 없음 | 404 `NOT_FOUND` |
| E1 · E6 I3 시작 실패 | [ai-api 오류 규칙](../conventions.md#ai-api에서-넘어오는-오류)(보통 502, 3초 초과 504), 작업은 `failed` |

## 클래스

| 클래스 | 하는 일 |
|---|---|
| `chat/ChatController` · `chat/ChatService` | E1 작업 만들기와 I3 호출(`ChatService.send`는 E6도 씀) |
| `diagnosis/DiagnosisController` · `diagnosis/DiagnosisService` · `diagnosis/DiagnosisRepository` | E2 리포트 읽기 · E6 진단 작업 시작 |
| `notification/NotificationController` · `notification/NotificationRepository` | E5 알림 읽기 (E4 알림 쓰기도 저장소를 같이 씀) |
| `job/JobLauncher` | E1 · E6 작업 저장 → 시작, 시작 실패면 `failed` |
| `control/ControlController` | E3 · E4 경로 (E4는 `IdempotentRequests`로 감싸고, 끝나면 `ControlNotifier`) |
| `control/ControlTypes` | 제어 요청 record · enum(상태 · 결정 · 감사 action) |
| `control/ControlService` | E3 목록, E4 결정 |
| `control/AllowList` | 허용 · 차단 목록 재검사 |
| `control/ShadowCommandReconciler` | E3에서 command Shadow reported 확인 |
| `control/ControlRepository` | 조건부 상태 전이 · 감사 기록 추가 · 차단 목록 읽기 |
| `control/ControlNotifier` | E5 제어 알림 쓰기 |
| `aws/ShadowClient` | named Shadow 읽기 · desired 쓰기 |

## 한도

- E3 · E5는 최근 50개를 한 번에 준다(페이지 없음). E3은 `executing` 요청마다 Shadow 읽기 1번, 요청마다 감사 기록 Query 1번을 한다.
- 조회 주기: E3 5초(실행 중 2초) · E5 10초.
- E1 · E6은 AI 요청 수 한도를 받는다.

## 알려진 한계

- 지원하는 쓰기는 최대 수요전력 초기화 하나이고, 다시 읽기 일치는 `maxDemandW = 0`으로 판단한다. 쓰기 명령을 늘리려면 명령별 기대값이 계약에 필요하다.
- 설비별 잠금이 프로세스 안(`synchronized`)이다. 배포 중 새 인스턴스와 옛 인스턴스가 잠깐 함께 뜨는 동안은 두 인스턴스 사이를 막지 않는다(앞 요청은 30초 뒤 `failed`).
- `AUTOBRIDGE_METER_DEVICES`가 비어 있으면 모든 승인을 403으로 거절한다.
- 허용 목록 재검사에서 막힌 시도는 감사 기록에 남기지 않는다. `blocked` 감사 기록 · `autobridge_blocked`는 AI 칸이다.
- `expiresAt`은 표시용이다. 서버는 오래된 제안을 만료시키지 않는다.
- E5의 `since` 파라미터는 쓰지 않는다.

## 시험

| 시험 | 확인하는 것 |
|---|---|
| `control/ControlServiceTest` | 무단 실행 403 + `denied_without_approval`(상태 그대로), 승인 → Shadow desired → executing, 가상 미터 아님 · 허용 목록 밖 · 오프라인은 pending 유지, 동시 승인에서 Shadow 쓰기 요청당 1번, 같은 설비 두 요청 중 1건만 executing, E3 status 필터, 거절 뒤 결정 409, 무단 시도 → 승인 → E3 done · readback 한 흐름 |
| `control/ShadowCommandReconcilerTest` | 불일치 · 게이트웨이 실패 · 30초 무응답 failed, 다른 요청의 reported는 기다림, 두 번째 확인은 감사 기록 없음, Shadow 읽기 실패 시 그대로 |
| `control/AllowListTest` | 최대 수요전력 초기화 허용, 읽기 포인트 · 값 · 주소 불일치 · 다른 쓰기 포인트 거절, 1100 밖의 칸 거절, 이름을 바꾼 Wh RESET 거절, 공용 판정 사례 파일 `control-allowlist.cases.json` 전부 |
| `control/ControlNoteTest` · `control/ControlNotifierTest` | `note` 검사 · 감사 기록, `expiresAt`, 승인 · 거절 알림 · 알림 실패가 결정을 막지 않음 |
| `chat/ChatServiceTest` · `diagnosis/DiagnosisServiceTest` · `notification/NotificationRepositoryTest` | E1 시작 · 맥락 · 시작 실패와 `prompt` 길이, E6 진단 작업 시작 · `prompt` 500자, E2 없으면 404, E5 계약 칸만(저장 칸 제외) |
| `control/AgentControlContractTest` · `control/ControlDecisionContractTest` (contract) | E1~E5 응답 · 403 Problem을 계약으로, E4 Shadow desired를 `CommandDesired`로 |
| `DynamoDbIntegrationTest` (integration) | 동시 전이 2건 중 1건만 성공, 이전 상태 · updatedAt 조건, 같은 시각 감사 기록 3줄 모두 추가 |
