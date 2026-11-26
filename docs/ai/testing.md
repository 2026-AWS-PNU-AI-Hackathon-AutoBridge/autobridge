# 시험

`ai/tests/` 아래에 있고 `ai/` 폴더에서 pytest로 돌린다. 기본 시험은 AWS 없이 돈다 — DynamoDB · S3 · Transcribe는 moto, Bedrock · 게이트웨이 HTTP · Agent 모델은 가짜를 넣는다.

## 폴더 · 마커

| 폴더 | 내용 | 마커 |
|---|---|---|
| `tests/unit/` | 모듈 단위 시험 (moto · 가짜 Bedrock). 가상 시험은 소켓 없이 `direct_link`로 돈다 | 없음 (일부 파이프라인 시험만 `contract`) |
| `tests/unit/pipeline/` | 파이프라인 단계 — 흐름(`test_flow`) · 읽기 · 묶음 점유(`test_parse`) · 진입점(`test_entries`) · 토큰 계량(`test_metering`). 공용 도움은 `support.py` | 없음 (일부 `contract`) |
| `tests/property/` | Hypothesis 속성 시험 — 규칙 검사 · 읽기 묶음 | 없음 |
| `tests/integration/` | 실제 Modbus TCP 가상 미터 · 게이트웨이를 임의 포트에 띄우는 시험. `twin/`(가상 미터 · 게이트웨이 · 고장 · 정기 시험)과 `test_pipeline_modbus.py`(실제 미터로 고장 시험 → 수리 → done, 고장마다 `direct_link`와 Modbus 판정이 같은지) | `integration` (tests/conftest.py가 자동으로 붙임) |
| `tests/contract/` | 계약 스키마 · 예시 · 테이블 정의로 검증 | `contract` |
| `tests/eval/` | 실제 Bedrock을 부르는 시험 | `eval` |
| `tests/fixtures/` | GIMAC1000 40줄 프로파일 · 정답표 · 쪽 글자 · BACnet 목록 | — |
| `tests/support.py` | 시험 공용 도움 — `EnvSettings`(.env를 읽지 않는 설정) · `ddb_resource` | — |
| `tests/eval/gold/` | 여러 제조사 매뉴얼 정답표 `<문서 id>.csv` (매뉴얼 원문은 넣지 않음) | — |

마커는 `pyproject.toml`의 `[tool.pytest.ini_options]`에 등록돼 있고 `--strict-markers`라 모르는 마커는 오류다.

```bash
uv run pytest -m "not contract and not eval and not integration" --cov=autobridge_ai  # CI check job (약 22초)
uv run pytest -m "integration and not contract and not eval"                         # CI integration job (약 60초)
uv run pytest -m contract                                                            # CI contract job
uv run pytest -m eval                                                                # 실제 Bedrock (자격 증명 필요)
uv run pytest tests/integration/twin -k gateway                                      # 일부만
uv run pyright                                                                       # 타입 검사 (standard)
```

| 환경 변수 | 있으면 |
|---|---|
| `CONTRACTS_DIR` | 계약 폴더 (기본 `../docs/contracts`) |
| `AUTOBRIDGE_GIMAC_PDF` | GIMAC1000 매뉴얼 원본 PDF로 코드 추출 332줄 · 근거 원문 대조 같은 실제 PDF 시험을 돌린다. 없으면 건너뜀 |
| `AUTOBRIDGE_SAMPLE_MANUALS` | 실제 매뉴얼 묶음 시험(`tests/eval/test_manuals_eval.py`)의 목록. 없으면 건너뜀 |

- 실제 매뉴얼 PDF는 재배포할 수 없어 저장소에 넣지 않는다. CI는 근거 줄로 만든 합성 쪽 글자와 `tests/unit/conftest.py`가 시험 때 만드는 작은 PDF를 쓴다.
- 커버리지는 `autobridge_ai`만 세고, 생성 모델(`contracts/*_models.py`)은 뺀다. 문턱은 `pyproject.toml`의 `fail_under = 85`(단위 시험만의 값 88%보다 조금 아래)이고 CI check job이 건다.
- 단위 시험의 가상 시험은 `tests/unit/conftest.py`의 `direct_twin`이 파이프라인 TwinTest · 수리 Agent의 `run_twin_test`를 `direct_link`(같은 프로세스에서 미터 모델을 바로 읽음 — 값 · 예외 코드는 같고 소켓 · 통신 지연만 없음)로 바꿔 돈다. 실제 Modbus 연결(`modbus_link`, 기본)은 `tests/integration/`이 본다.
- 타입 검사는 pyright `standard`다. 시험 실행 환경만 Optional 접근 규칙 5개를 끈다(없으면 시험이 어차피 실패).

## 계약 시험 목록 (`uv run pytest -m contract`)

계약 테이블은 [../contracts/dynamodb-tables.json](../contracts/dynamodb-tables.json) 정의 그대로 moto에 만든다(키 · 키 형식 · GSI · ttl). 실제 AWS는 부르지 않는다.

| 계약 항목 | 시험 (`tests/…`) |
|---|---|
| 스키마마다 생성 모델 (내부 · 메시지 전부) | `contract/test_contract_models.py::test_every_schema_has_a_generated_model` |
| I1~I8 요청 · 응답 예시 ↔ 생성 모델 | `contract/test_contract_models.py::test_internal_examples_round_trip` |
| I1~I8 실제 응답 — 예시 요청 → 실제 라우터 → 상태 코드 · `X-Request-Id` · 응답 스키마, 20초 안. I1~I6은 실제 서비스(AWS는 moto, Bedrock · 게이트웨이 HTTP만 가짜), I7은 가짜 서비스 | `contract/test_internal_api.py::test_every_operation_matches_contract` |
| I7 → 로컬 실행기가 받은 요청이 PipelineInput, 실행 끝이 StepOutput | `contract/test_internal_api.py::test_i7_reaches_local_runner` |
| ai-api 오류 — 토큰 없음 · 틀림 401, 틀린 요청 400, 없는 경로 404가 Problem, `/health`는 토큰 없이 | `contract/test_internal_api.py::test_errors_are_problems` · `test_health_needs_no_token` |
| I4 — S3 profile.json(생성 모델 검증 뒤 저장) · `autobridge_registry` 항목 칸 · 키 형식 · UTC 시각 · pointsCount | `contract/test_internal_api.py::test_i4_result_is_registry_version` |
| I3이 쓴 `jobs` 대화 칸 (이전 상태 조건 · result = ChatResult) | `contract/test_internal_api.py::test_every_operation_matches_contract` |
| 메시지 7종 + ProfileDoc 예시 ↔ 생성 모델 | `contract/test_contract_models.py::test_message_examples_round_trip` |
| 메시지 7종 + ProfileDoc 예시 ↔ JSON Schema, 필수 칸 하나라도 빠지면 거절 | `contract/test_messages.py::test_message_examples_match_json_schema` · `test_schema_rejects_each_missing_required_field` |
| ShadowConfigDesired — 게이트웨이가 계약 예시를 적용(null 칸이 지워져 와도), reported = 스키마 그대로 | `contract/test_messages.py::test_gateway_applies_contract_config_desired` |
| ShadowConfigDesired — 게이트웨이 손 모델이 계약 예시를 받음 | `contract/test_messages.py::test_hand_config_model_accepts_contract_example` |
| ShadowTwinDesired — 가상 미터 전압 · 30527 경보 비트 · twin reported에 반영 | `contract/test_messages.py::test_meter_applies_contract_twin_desired` |
| Telemetry — 게이트웨이가 만듦 (스키마 · 계약 밖 칸 없음 · UTC) | `contract/test_messages.py::test_gateway_telemetry_matches_schema` |
| CommandDesired 읽기 → CommandReported 만듦 | `contract/test_messages.py::test_gateway_reads_command_desired_and_reports_schema` |
| ProfileDoc — GIMAC 40줄 fixture · 포인트 규칙 | `contract/test_profile_doc.py` |
| ProfileDoc — 게이트웨이가 S3에서 읽음 (틀리면 적용 안 함) | `contract/test_messages.py::test_gateway_reads_profile_doc_from_s3` |
| PipelineInput · StepOutput — 단계가 만들고 읽음 (dryRun 포함) | `contract/test_pipeline_messages.py` · `contract/test_step_handlers.py` · `unit/pipeline/test_flow.py`의 `contract` 표시 시험 |
| 코드의 표 이름 = 계약 표 · 접두사 | `contract/test_tables.py::test_code_table_names_are_contract_tables` |
| `autobridge_telemetry` 항목 = Telemetry 칸 + ttl (로컬 모드) | `contract/test_tables.py::test_telemetry_item_is_message_fields_plus_ttl` |
| `autobridge_devices` bySite 읽기 | `contract/test_tables.py::test_devices_read_by_site_index` |
| `autobridge_jobs` · `autobridge_traces` · `autobridge_job_logs` 키 · ttl | `contract/test_pipeline_messages.py::test_table_keys_match_contract` |
| 파이프라인이 쓴 `jobs` 진행 칸 = 공개 Job 스키마, `job_points` = Point, `job_logs` = Job.logs 한 줄, 수리 Runtime이 쓴 `traces` = Span, draft = ProfileDoc | `contract/test_ai_tables.py::test_pipeline_items_match_table_contract` · `unit/pipeline/test_flow.py::test_read_and_fail_paths_write_job_contract_fields` |
| 운영 Agent · 경보 Lambda가 쓴 `control_requests` · `audit` · `blocked` · `diagnoses` · `notifications` · `traces` 키 · ttl | `contract/test_ai_tables.py::test_ops_items_match_table_contract` |
| 같은 항목의 칸 = ControlRequest · Blocked · Diagnosis · Notification, `job_points` = Point | `contract/test_ops_contract.py` · `contract/test_job_points.py` |
| `autobridge_tests`(TestSummary 칸 하나씩) · `autobridge_regression`(RegressionRun + site · ttl) | `contract/test_ai_tables.py::test_results_items_match_table_contract` · `contract/test_test_summary.py` |
| 이미지 5종 플랫폼 (runtime만 arm64) | `contract/test_images.py::test_ci_builds_five_images_on_planned_platforms` |
| 이미지 CMD → 실제 모듈 · 진입점 | `contract/test_images.py::test_dockerfile_cmd_points_to_real_module` |

## 생성 모델

`uv run poe gen-models`가 계약을 읽어 두 파일을 만든다. 손으로 고치지 않고, 결과를 커밋한다(CI contract job이 차이를 검사).

| 원본 | 생성 파일 |
|---|---|
| `openapi.internal.json` | `src/autobridge_ai/contracts/internal_models.py` |
| `messages.schema.json` | `src/autobridge_ai/contracts/message_models.py` |

옵션은 `pyproject.toml`의 `[tool.datamodel-codegen]`(snake_case 칸 + camelCase 별칭, `populate_by_name`)이다. 생성 파일은 ruff · 커버리지에서 뺀다.

## API 시험

ai-api 라우터는 구현을 직접 import하지 않고 `api/services.py`의 Protocol에 기댄다. `api/wiring.build_services()`가 설정으로 실제 구현을 연결하고, 시험은 `create_app(services)`에 가짜 서비스를 넣는다.

| 시험 | 내용 |
|---|---|
| `tests/contract/test_internal_api.py` (`-m contract`) | 모든 경로에 `examples.json` 요청 → 실제 라우터(I1~I6은 실제 서비스 — AWS는 moto, Bedrock · 게이트웨이 HTTP만 가짜, I7만 가짜 서비스) → 20초 안 · 상태 코드 · 응답 스키마. 토큰 없음 · 틀림 · 틀린 요청 · 없는 경로가 Problem |
| `tests/unit/test_api.py` | 토큰 규칙 · 오류 → Problem · 운영 설정(기본값 aws · 토큰 필수 · 로컬 전용 경로 숨김) |
| `tests/unit/test_api_wiring.py` | I5 · I6 · I7 연결 |
| `tests/unit/test_interpret.py` | I1 사전 · 기본값 근거 · 오류, I2 moto Transcribe · 실패 · 시간 초과 |
| `tests/unit/test_chat.py` | I3 설비 대화 · 작업 대화(가짜 Bedrock) · 새 진단 · 실패 · 이미 처리된 작업 · 풀이 꽉 참 · Runtime이 없을 때 501 |
| `tests/unit/test_ops_agent.py::test_device_chat_runs_ops_runtime` | 설비 대화 → 로컬 Runtime(실제 HTTP) → 운영 Agent(가짜 모델 · 가짜 인터프리터, moto) → 진단 저장 · ChatResult |
| `tests/unit/test_finalize.py` | I4 사람 수정 · 허용 밖 칸 400 · 재호출(다른 작업 뒤에도) · 이어서 등록(첫 값 유지) · 새 버전 · 오류 |
| `tests/integration/twin/test_edge_http.py` | 게이트웨이 `/health` · `/identify`(꺼지면 409, 운영 주소 · 포트 제한, 연결 칸이 없으면 400) · `/local/shadow`(쓰기 · 읽기 · 이름 검사 · aws에서 404) · 내부 토큰 · 틀린 본문 · 없는 경로도 Problem |

기능별 시험 목록은 각 기능 문서의 9절에 있다.
