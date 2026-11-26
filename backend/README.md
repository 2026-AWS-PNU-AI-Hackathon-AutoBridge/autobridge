# backend — 공개 API 서버

AutoBridge 화면이 부르는 공개 API(`/api/v1/…`)를 제공하는 Spring Boot 서버다. 작업 접수 · 검토 · 승인 · 산출물, 설비 · 가상 미터 · 제어 승인, Google 로그인을 맡고, 문서 읽기 · 시험 · Agent는 ai-api와 Step Functions 파이프라인을 부른다.

- Java 21 · Spring Boot 4 · Jackson 3 · Gradle(Kotlin DSL) · AWS SDK for Java v2 · openhtmltopdf
- 문서: [docs/backend/](../docs/backend/README.md) — API 레퍼런스 · 패키지 구조 · 인증 · 설정 · 데이터 모델

## 준비

- JDK 21
- Docker — 로컬 저장소(DynamoDB Local · S3 호환)와 `integrationTest`(Testcontainers)에 필요

## 실행

```bash
# 저장소 · ai-api · 게이트웨이 · 가상 미터 · backend를 한 번에 (레포 최상위에서)
scripts/dev.sh

# backend만 — 저장소(:8001 · :9000)가 떠 있어야 한다
docker compose up -d   # 레포 최상위에서
cd backend && ./gradlew bootRun --args='--spring.profiles.active=local'
curl -s localhost:8080/api/actuator/health/liveness   # 프로세스만 (ai-api 없이도 UP)
```

- 프로필(`local` · `aws`)을 꼭 고른다. 프로필 없이 띄우면 시작하지 않는다. 환경 변수는 [configuration.md](../docs/backend/configuration.md).
- "backend만" 띄우면 게이트웨이 주소(`AUTOBRIDGE_EDGE_URL`)가 비어 있어 Shadow가 프로세스 메모리 모드가 된다. 이때 C4(가상 미터) · E4(제어 실행) · B3(설비 설정)이 쓴 값은 게이트웨이에 닿지 않는다. 게이트웨이를 따로 띄웠다면 `AUTOBRIDGE_EDGE_URL=http://localhost:8090 ./gradlew bootRun …`으로 넣는다. `scripts/dev.sh`는 이 값을 넣고 띄운다.
- 하위 서비스(ai-api · 게이트웨이 · DynamoDB · S3) 상태는 `curl -s localhost:8080/api/actuator/health/downstream`으로 본다. 하나라도 DOWN이면 503이다.
- 개발용 로그인(local 프로필): `GET /api/v1/me`로 `XSRF-TOKEN` 쿠키를 받은 뒤 `POST /api/v1/auth/dev-login`(헤더 `X-XSRF-TOKEN`, 본문 `{"role":"admin"}` 또는 `{"role":"member"}`). 자세히는 [auth.md](../docs/backend/auth.md#개발용-로그인-local-프로필만).

## 시험

| 명령 | 하는 일 |
|---|---|
| `./gradlew test` | 단위 시험 + HTTP 동작 시험 + 패키지 구조 시험(`ArchitectureTest`) |
| `./gradlew integrationTest` | DynamoDB Local(Testcontainers) 통합 시험 |
| `./gradlew contractTest` | 응답 · 요청을 `docs/contracts/` 계약으로 검사 (`-PcontractsDir=…`로 바꿀 수 있음) |
| `./gradlew spotlessCheck` · `spotlessApply` | 서식 검사 · 맞추기 |
| `./gradlew bootJar` | `build/libs/app.jar` — `Dockerfile`이 이 파일을 복사 |

CI와 같은 검사: 레포 최상위에서 `scripts/check.sh backend`.
