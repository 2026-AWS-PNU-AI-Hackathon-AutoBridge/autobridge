# 문서 살피기 · 읽기(PDF · Excel) · 표준화 · 검사 · 생성

- 관련 문서: [backend](../../backend/README.md) (작업 · 검토 화면) · 단계 입출력 [pipeline.md](../pipeline.md) · ProfileDoc [messages.md](../messages.md#profiledoc)
- 한 줄 요약: 매뉴얼을 살피고 읽어(PDF · Excel) 표준 포인트로 바꾸고, 규칙 검사를 거친 프로파일 초안을 만든다. 파이프라인 단계 핸들러도 여기서 다룬다.
- 기준값: `src/autobridge_ai/core/dictionary.yaml`(표준 이름 · 단위 · 변환) · `core/validate.py`(`MAX_READ` · `TYPE_COUNT` · `FORMAT_TYPES` · `REGISTER_TABLES` · `ENUMS`) · `core/inspect.py`(`SCANNED_CHARS_PER_PAGE` · `GROUP_SIZE` · `HEADER_SCAN_ROWS` · `REGISTER_WORDS` · `MAX_HEADER_CHARS`) · `core/parse_pdf.py`(`HEADERS` · `PAGE_IMAGE_SCALE`) · `core/parse_excel.py`(`HEADER_SCAN_ROWS` · `SAMPLE_ROWS`) · `core/pdf_text.py`(`GLUED_WORD_LEN` · `SPACE_RATIO` · `MIN_WORDS` · `SAMPLE_PAGES`) · `core/sheet_tables.py`(`MAX_SUB_HEADER_ROWS` · `MIN_HEADER_CELLS`) · `core/numbering.py`(`HOLDING` · `INPUT` · `ONE_BASED` · `ZERO_BASED`) · `store/s3.py`(`page_key`) · `core/standardize.py`(`BATCH_ROWS` · `IMPORT_WORDS` · `EXPORT_WORDS` · `EITHER_WORDS` · `EX_NOTE` · `SYSTEM`) · `core/generate.py`(`SCHEMA_VERSION` · `SWAP_CHECK` · `MODEL_CHECK`, 묶음 최대 칸 수는 `validate.MAX_READ`) · `config/models.yaml`(`reading.thinking`) · `pipeline/limits.py`(`CLAIM_S` · `MAX_REPAIR` · `GROUP_BUDGET_S` · `JOB_TOKEN_LIMIT`) · `pipeline/steps/inspect.py`(`READABLE`) · `pipeline/steps/finish.py`(`FINISH`) · `store/dynamodb.py`(`AI_JOB_FIELDS` · `AI_TRANSITIONS` · `TRACE_TTL_S`)

## 0. 한눈에 보기

- 읽기: 문서 종류를 코드가 가리고(6-3), PDF는 코드 추출과 AI 읽기를 칸마다 대조하며(6-4 · 6-5), Excel은 셀을 코드가 읽고 열 의미만 AI가 정한다(6-6). GIMAC1000 매뉴얼(21쪽)에서 코드 추출은 표 332줄이다.

- 표준화: 표 줄마다 코드가 사전 후보를 좁히고(단위 · 이름 · 상 · 방향), AI(Sonnet)는 그 보기 안에서만 고른다. 보기에 없으면 미분류이다. 번호 · 자료형 · 계산식 · 근거는 코드가 만든다(6-7).
- 프로파일 초안: 읽을 포인트로 읽기 묶음(연속 칸, 최대 124칸, fc · 지원 조건마다 따로)을 계산하고 ProfileDoc을 만든 뒤 같은 자리에서 규칙 검사를 돌린다(6-8 · 6-9).
- 산출물(포인트 CSV · BACnet CSV · 연동 설정서)은 backend가 확정 프로파일로 만든다(이 문서 범위 밖).

## 1. 용어

- 두 번 읽기: AI가 읽은 표와 코드가 글자 그대로 뽑은 표를 맞대 보는 것. 다른 줄은 "확인 필요"로 올린다.
- 쪽 묶음: AI에게 한 번에 보내는 표가 있는 쪽의 번호 목록.
- 확인 필요: 사람이 검토할 줄. 켜는 판정은 코드 규칙으로만 한다 ([architecture.md 2절](../architecture.md#2-읽기--재시도-원칙)).
- 사전 후보(보기): 표 줄 하나에 대해 코드가 사전에서 좁힌 표준 이름 목록. AI는 이 안에서 하나를 고르거나 `unmapped`를 고른다.
- 미분류: 보기가 없거나 AI가 `unmapped`를 고른 줄. `kind=unclassified`, 이름은 `unclassified_<매뉴얼 번호>`.

## 2. 흐름

1. 문서 살피기: 파일 앞 바이트로 PDF · XLSX · 글자(CSV)를 가르고, 종류 · 쪽 수 · 표가 있는 쪽 · 쪽 묶음 · 표 줄 수를 정한다 (`inspect_document`).
2. 쪽 파일: PDF 모든 쪽을 PNG(144dpi) · 글자로 만들어 S3 `pages/{docKey}/p{n}.png · p{n}.txt`에 올린다 (`page_assets` → `store.s3.put_pages`). 근거 뷰어가 이 파일을 본다.
3. 코드 추출: pdfplumber가 레지스터 표의 줄을 칸 글자 그대로 뽑는다 (`extract_code_rows`).
4. AI 읽기: 쪽 묶음마다 그 쪽만 담은 PDF를 Bedrock Converse 문서 입력으로 보내고, 구조화 출력(json_schema)으로 표 줄을 받는다 (`read_ai_rows`).
5. 대조: 코드 추출과 AI 읽기를 번호(register)로 짝지어 칸마다 비교하고, 다른 줄에 `mismatches`를 붙인다 (`compare_rows` · `parse_pdf_manual`). 묶음별 읽기를 따로 모은 경우(파이프라인 ParsePages)는 `combine_reads`가 겹친 쪽 합치기 · 쪽 다시 읽기 · 대조를 한다(`parse_pdf_manual` = 묶음마다 `read_ai_rows` + `combine_reads`).
6. Excel: 표 머리글 줄을 코드가 찾고, 머리글과 앞 5줄을 AI에게 보여 열 의미(칸 → 열 번호)를 받은 뒤, 코드가 모든 셀을 그 열 의미대로 옮긴다 (`parse_excel_manual`).
7. 표준화: 대조 결과(RowCheck) 또는 표 줄(TableRow)마다 코드가 사전 후보를 좁히고, 후보가 있는 줄만 50줄(`BATCH_ROWS`)씩 Sonnet에 보내 고르게 한 뒤, 코드가 Point를 만든다 (`standardize`).
8. 프로파일 초안: 읽을 Point로만 읽기 묶음을 계산하고, 쓰기 명령까지 모든 Point를 담은 ProfileDoc을 만든 뒤 `validate_profile`을 돌려 함께 돌려준다 (`generate_profile`).
9. 파이프라인: 위 단계를 Step Functions의 단계 Lambda 9개가 차례로 부르고, 로컬에서는 `local_runner`(I7)가 같은 함수를 차례로 부른다 (6-10).
- 스캔 PDF(Textract) · BACnet 목록은 아직 읽지 않는다(7절).

## 3. 데이터 모양

- **ProfileDoc**(확정 프로파일, S3 `profiles/{profileId}/v{n}/profile.json`): 모델은 계약 생성 모델 `contracts/message_models.py`의 `ProfileDoc`을 그대로 쓴다(손으로 다시 정의하지 않음). JSON은 camelCase.
  - `range`는 매뉴얼에 적힌 원값 범위(단위 변환 전)이다 — 계약 예시와 같음.
  - `transform.inputs.giga`는 계약상 모든 포인트에 필수라, 식(`expr`)에 `giga`가 없는 포인트는 이 입력을 쓰지 않는다(10절).
- **예시 fixture** `tests/fixtures/profile_gimac1000.json`: GIMAC1000 V4.4 매뉴얼에서 손으로 옮긴 40줄(1쪽 30001~30065 · 5~6쪽 DI 카운터 · Error 카운터 · Giga 카운터). 근거 원문은 매뉴얼 표의 한 줄 그대로, 줄 번호는 표 머리글 다음 줄이 1. 지원 조건 `requires`는 비고에 "EX Model"이 있는 12줄만 `{"model": "EX"}`, 나머지는 null. 표준화 · 가상 미터 · 채점 시험이 재사용한다.
- **Issue**(검사 결과 한 건, 내부 값): `code` · `level`(error | review) · `message` · `point_id`.
- **ManualFact**(모순 검사 입력, 내부 값): 매뉴얼 한 곳의 설정값 `key` · `value` · `page` · `text`. 읽기 단계가 채운다.
- `TableRow` (표 한 줄, `core/parse_pdf.py`): `page` · `row`(쪽 안 줄 번호, 1부터) · `register` · `address` · `byte` · `name` · `range` · `unit` · `format` · `access` · `swap` · `note`. 값은 문서 글자 그대로(문자열)이고 해석(30001 → 0, F004 → float32)은 표준화 · 검사가 한다. JSON은 camelCase.
- `Inspection` (`core/inspect.py`): `docType`(text_pdf · scanned_pdf · excel · bacnet_list · unknown) · `pages`(PDF만, 시트는 null) · `tablePages` · `pageGroups`(묶음마다 보낼 쪽 번호 목록, 표가 있는 쪽만) · `tableRows`(코드 추출로 센 글자 PDF만, 나머지는 null) · `reasons`(판별 근거 문장).
- `RowCheck` (한 줄 대조): `page` · `row` · `register` · `codeRead`(TableRow) · `aiRead`(TableRow) · `mismatches` · `needsReview`(mismatches가 있으면 true). `codeRead` · `aiRead`는 근거 뷰어 Evidence의 `codeRead` · `aiRead` 재료이다.
- `mismatches` 값: 다른 칸 이름(page · register · address · byte · name · range · unit · format · access · swap · note), `ai_missing`(코드에만 있음), `code_missing`(AI에만 있음), `ai_failed`(그 쪽의 AI 읽기 실패), `reread:<칸>`(겹친 쪽 두 AI 읽기가 다른 칸).
- `PdfParse`: `rows`(RowCheck 목록, 코드 줄 순서 + AI에만 있는 줄) · `codeRows` · `aiRows` · `mismatched` · `failedPages` · `retriedPages`(1쪽 단독으로 다시 읽은 쪽).
- `Standardized` (`core/standardize.py`, 내부 값): `points`(계약 생성 모델 `Point` 목록, 표 줄 순서) · `reads`(pointId → RowCheck, 입력이 RowCheck일 때) · `skipped`(번호가 숫자가 아니거나 같은 번호가 또 나온 줄) · `ai_failed`(재질문도 틀 검사에 실패한 묶음이 있음). `unconfirmed`(번호 체계를 확인하지 못한 줄과 그 사유 — 원문 그대로 두고 Point · 읽기 묶음은 만들지 않음).
- `Block` (`core/generate.py`, 내부 값): `fc` · `start` · `count` · `model`(지원 조건 `requires.model`, 없으면 None) · `point_ids`. ProfileDoc의 `readBlocks`는 이 중 `[start, count]`만 담는다(fc · 지원 조건은 묶음 안 포인트에서 앎).
- `Draft` (`core/generate.py`): `profile`(ProfileDoc) · `issues`(`validate_profile` 결과).
- `ExcelParse` (`core/parse_excel.py`): `sheet` · `headerRow`(Excel 줄 번호) · `headers` · `columns`(칸 → 열 번호, 없으면 null) · `rows`(TableRow — `page`는 시트 번호, `row`는 Excel 줄 번호) · `aiFailed`.

## 4. 모듈 · 주요 파일 · 실행 환경

| 파일 | 하는 일 |
|---|---|
| `core/dictionary.yaml` · `core/dictionary.py` | 표준 포인트 사전과 로더 `get_dictionary()` (모르는 칸 · 단위표에 없는 단위 · sensor/point 없는 태그는 읽을 때 거절) |
| `core/validate.py` | `validate_profile(doc, pages, facts=())` → `list[Issue]` (`pages`는 쪽 번호 → 쪽 글자, 필수), `errors()` · `evidence_in_page()` · `register_to_address()` |
| `core/inspect.py` | 문서 살피기 — 종류 판별 · 표가 있는 쪽 · 쪽 묶음 |
| `core/parse_pdf.py` | PDF 표 코드 추출(pdfplumber) · 쪽 이미지(pypdfium2) · 쪽 글자 · AI 읽기 · 대조 |
| `core/parse_excel.py` | Excel 표 — 시트 표 찾기 · AI 열 의미 · 셀 옮기기(openpyxl) |
| `core/sheet_tables.py` | 시트 안 표 찾기 — 여러 줄 머리글 · 좌우로 붙은 표 · 표 안 소제목 줄 (코드 100%) |
| `core/pdf_text.py` | PDF 글자 뽑기 설정 — 낱말 사이 공백이 사라진 문서만 글자 크기 비례 틈으로 띄어쓰기 (코드 100%) |
| `core/notation.py` · `core/addressing.py` · `core/numbering.py` | 표기 해석(자료형 · 속성 · 배율 · 단위 · 워드 순서 · 주소 글자) · 두 번호 열의 관계 다수결 · 문서의 번호 체계 문장 |
| `core/standardize.py` | 표준화 — 사전 후보 좁히기(`candidates`) · AI 선택 · Point 만들기(`standardize`) |
| `core/generate.py` | 읽기 묶음 `plan_blocks` · `read_blocks`, 프로파일 초안 `generate_profile` |
| `core/bedrock.py` | Converse 구조화 출력 호출 하나(`converse_json`) · 호출 기록 한 줄 · adaptive 재시도 클라이언트 |
| `store/s3.py` | S3 경로 규칙 · 쪽 파일 올리기 (`AUTOBRIDGE_BUCKET` · `AUTOBRIDGE_S3_ENDPOINT`) |
| `store/dynamodb.py` | `autobridge_job_points` 쓰기 `put_job_points`, `autobridge_jobs` 읽기 · AI 칸 쓰기 `get_job` · `update_job` · 진행률 올리기 `raise_job_progress`, `autobridge_traces` 추가 `put_traces`, 작업 토큰 더하기 `add_job_tokens` · `autobridge_job_logs` 추가 `add_job_log` (`AUTOBRIDGE_TABLE_PREFIX` · `AUTOBRIDGE_DYNAMODB_ENDPOINT`) |
| `pipeline/handlers.py` · `pipeline/steps/` | 단계 Lambda 9개 `inspect` · `parse` · `standardize` · `validate` · `generate` · `twintest` · `repair` · `finish` · `fail` (핸들러 `(event, context)`, steps 이미지 하나에서 CDK가 함수마다 고름). 단계 코드는 `steps/<이름>.py`, `handlers.py`는 이름만 다시 내보낸다 |
| `pipeline/local_runner.py` | I7 로컬 실행기 `run_pipeline` · 백그라운드 시작 `start_pipeline` |

- 단계 Lambda는 `steps` 이미지 하나에서 핸들러만 다르다([architecture.md 1절](../architecture.md#1-실행-단위)).

## 5. 계약

- 계약 파일은 [../../contracts/README.md](../../contracts/README.md). 읽기와 관련된 칸: Point의 선택 칸 `requires`(지원 조건), `readBlocks`의 fc 규칙(묶음 안 포인트의 `source.fc`), PipelineInput의 선택 칸 `dryRun`(없으면 false). 단계 입출력 · `autobridge_jobs`에 쓰는 칸은 [pipeline.md](../pipeline.md).
- `Inspection.docType` · `pages` · `tableRows`는 I1 Interpretation의 같은 이름 칸에, `tablePages` · `pageGroups` · `reasons`는 내부 결과이다. StepOutput에는 `pageGroups` 칸이 없다(묶음은 extract.json으로만 나눔, 6-10).

- `autobridge_job_points`(PK jobId · SK pointId) 쓰기 (`put_job_points`):
  - AI 칸: Point 모델의 모든 칸(camelCase, 실수는 Decimal) + `codeRead` · `aiRead`(RowCheck가 있을 때, TableRow camelCase) + `pageImageKey`(`pages/{docKey}/p{쪽}.png`, docKey를 줄 때) + `sheet`(Excel 근거 시트 이름). `textractRead`는 스캔 PDF 읽기(아직 없음)가 채운다.
  - 처음: `attribute_not_exists(pointId)` 조건 PutItem으로 AI 칸과 `reviewStatus=pending`(처음 값만)을 쓴다.
  - 이미 있으면(조건 실패): AI 칸만 `SET`하는 UpdateItem. backend 칸(`reviewStatus` · `reviewNote` · `editedChanges`)은 건드리지 않는다.
- `autobridge_jobs`(PK jobId): backend가 만든 항목에 AI 칸과 status만 UpdateItem한다(규칙은 [architecture.md 4절](../architecture.md#4-dynamodb-쓰기-규칙)). `tokens`(`{input, output}`)는 inspect가 `{0, 0}`으로 두고 `add_job_tokens`가 `SET tokens.input = tokens.input + :i …`(조건 `attribute_exists(tokens) AND #status <> :failed`)로 더한다.
- `autobridge_job_logs`(PK jobId · SK seq `0001…`, 칸 ts · step · level · message + ttl 7일): `add_job_log`가 마지막 줄 + 1을 `attribute_not_exists(seq)` 조건으로 쓴다. 동시에 같은 번호를 고른 호출은 다음 번호로 다시 쓴다.
- **S3 중간 결과**: `jobs/{jobId}/extract.json`(docKey · sourceKey · docHash · inspection · 쪽 글자 · reads(묶음 번호 → 그 묶음의 AI 줄 · 실패 쪽) · parse · points · numbering · wordOrder · identity) · `jobs/{jobId}/profile.draft.json`(ProfileDoc 초안, `draftKey`). 원본은 `uploads/{docKey}/source.{ext}`(ext는 작업 `doc.fileName`의 확장자). ParsePages 호출끼리는 `update_json`(읽은 ETag로 If-Match 쓰기, 412면 다시 읽어 고침)으로 extract.json을 써서 서로 덮지 않는다.

## 6. 처리 규칙

### 6-1. 표준 포인트 사전

- 표준 이름(`pointId`)은 사전에서만 고른다. 사전에 없으면 `kind=unclassified`, 이름은 `unclassified_<매뉴얼 번호>`.
- 태그: Project Haystack 4 (`ac elec volt sensor point` 등). 상 구분은 3.9.15부터 쓰는 Str 태그(`phaseVolt: L1-N` · `lineVolt: L1-L2` · `lineCurrent: L1` · `phasePower: L1`)로 둔다. 평균 전압 · 전류는 상 · 선간 중 어느 평균인지 매뉴얼에 없어 `avg`만 붙인다.
- 단위: 화면 단위 → BACnet 표준 단위 이름 · 번호 (`volts`=5 · `amperes`=3 · `kilowatts`=48 · `kilowatt-hours`=19 …).
- 변환: 매뉴얼 단위 → 화면 단위 곱셈 (W→kW · Var→kVAR · VA→kVA · Wh→kWh · Varh→kVARh · VAh→kVAh, 모두 ×0.001).
- 필수 4개 값: `volt_avg` · `curr_avg` · `power_active_total` · `energy_active_import` (Reading의 volt · curr · powerKw · energyKwh).

### 6-2. 규칙 검사 (`validate_profile`, 코드 100%)

고치지 않고 알리기만 한다. `error`는 틀린 값을 읽는 문제, `review`는 매뉴얼만으로 정할 수 없어 "확인 필요"인 것이다.

아래 표의 칸 자리 대조(BYTE · 단위 · 형식 암호 · 속성 자리)는 근거 행이 **GIMAC 꼴**(`번호 주소 BYTE …`이고 주소 = 번호 − 첫 번호, `table_row`)일 때만 한다. 그 밖의 표(다른 제조사 · 16진/10진 주소 열 · Offset 표)는 칸 자리를 모르므로 일반 검사(`_generic_checks`)만 한다: 근거 원문의 낱말이 쪽 글자에 있는지(공백을 뺀 글에서 — 병합 칸 · 줄바꿈으로 흩어진 칸, 단어 사이 공백이 사라진 글도 봄. 첫 낱말(번호)이 없으면 error, 일부만 없으면 review), 근거에서 알아본 자료형(`evidence_types` — 형식 암호 · `INT32` · `Unsigned Long` · 한 글자 오타 `Foat32`)이 하나이면 그 자료형과 같은지(없으면 review, 둘 이상이면 표준 포인트는 error), 칸 수 ↔ 자료형, 쓰기 fc ↔ access. Excel은 같은 (시트, 줄) 셀의 단위 · 배율 칸으로 식의 raw 계수도 다시 계산해 본다(`_cell_factor`).

| code | 검사 |
|---|---|
| `OVERLAP` | 같은 주소 공간(fc)에서 두 포인트의 칸이 겹침 (두 칸 값이 다음 번호를 덮음). 표준 포인트끼리면 error, 미분류 포인트와 겹치면 review (문서가 같은 칸을 두 표에 적기도 함 — EM24 식별 코드 300012) |
| `COUNT` | 칸 수 ↔ 자료형 (float32 · uint32 · int32 = 2칸, int16 · uint16 = 1칸, float64 = 4칸), 근거의 BYTE 열 = 칸 수 × 2. 형식표에 없는 형식(읽지 않는 포인트)은 BYTE만 맞춤. 그 읽지 않는 행의 미분류 포인트만 review, 형식표에 있는 형식의 칸 수 · BYTE 불일치는 미분류여도 error |
| `FORMAT` | 근거 행의 형식 암호 ↔ 자료형 (F004 = float32, F037 = uint32, F038 = int16, F217~F225 = int16 — GIMAC 7~8쪽 "Format 상세"의 "F038형식", 자료형 이름 `FLOAT32` · `UINT16` 등 = 그 자료형 — Excel · 다른 제조사 표, 대소문자 무시). 형식표에 없는 형식(F040 MAC · F041 IP · `STRING`)은 계약 자료형으로 나타낼 수 없어, 형식 암호가 없거나 둘 이상이면 자료형을 확인하지 못해 읽지 않음(읽기 묶음 밖, `readable_format` — 암호가 하나이고 형식표에 있을 때만 읽음). 형식을 읽을 수 없는 행은 표준 이름을 받은 포인트면 error, 미분류(`kind=unclassified`)면 review. 형식표에 있는 형식(F004 · F037 · F038 …)의 자료형 불일치는 미분류여도 error (틀린 자료형으로 읽게 됨). 행에서 단위 · 암호 · 속성을 하나로 확인하지 못하거나(암호 없음 · 둘 이상) 자료형을 모르는 암호면 통과시키지 않음. 보기 안의 값(kind · confidence · wordOrder · objectType) |
| `REGISTER_ADDRESS` | 주소 = 번호 − 첫 번호 (30001→0 · 40001→0 · 10001→0 · 1→0), 번호 범위 ↔ fc, 근거 원문의 REGISTER · ADDRESS 열과 대조 |
| `EVIDENCE` | Excel 근거(`validate_profile(..., cells=parse_excel_manual 결과)`)는 쪽 글자 대신 같은 (시트, 줄)의 셀로 검사: 근거 원문이 셀 원문에 있고, 근거 행은 열 의미대로 옮긴 셀로 만듦(`cells_row` — 번호 · 주소는 10진, 속성 RO · RW · WO → R · R/W · W, BYTE 열이 없으면 형식의 칸 수 × 2). PDF는 근거 원문이 그 쪽의 한 줄에 그대로 있는지 (공백은 하나로, `…`로 줄인 부분은 앞뒤 조각이 순서대로). 한 줄에 없으면 같은 번호로 시작하는 **행 묶음**에서 찾음: 번호 없는 다음 줄(줄바꿈된 범위 · 비고)은 근거에서 통째로 찾아 빼고, 남은 낱말은 형식 암호까지 그 줄에 순서대로 있고(코드 추출이 버린 초기값 칸은 없어도 됨) 나머지는 다음 번호 줄의 끝(여러 줄에 걸친 비고)과 같아야 함 (`_row_group`). 그 줄(같은 번호로 시작하는 줄 먼저, 행 묶음이면 첫 줄 + 쓴 이어진 줄)을 **근거 행**으로 삼아 다른 검사가 씀 — 근거를 줄여 인용해도 표 행 전체 · 비고로 검사. 행에서 번호 · 주소 · BYTE를 못 찾으면 error. 쪽 글자(`pages`)는 필수 입력이고, `None`이면 확인하지 못했다는 error 한 건 |
| `TRANSFORM` | 식은 수 · `raw` · `giga` · `+` · `*`만 쓴 `a·raw + b·giga` 꼴만 받음(그 밖은 error). 근거 행 비고에 "Giga 카운터 값(30531)"이 있으면 giga 계수 = 10⁹ × 변환 배율(10⁹는 가정, `GIGA_MULTIPLIER`)이고 입력이 그 카운터 번호와 맞음(30531~30535 → fc 4 · 주소 530~534 · uint16), 없으면 giga 계수 0. 계수는 AST를 연산별로 풀어 구하며 상수 × 선형식은 받고 변수 항끼리의 곱(`raw * giga`)은 거부 |
| `UNIT` | 화면 단위 = 사전 단위, BACnet 단위 = 사전 값, 식의 raw 계수 = 근거 행 단위의 변환 배율(W→kW면 0.001, 변환이 없으면 1) — 글자 포함이 아니라 계수 값으로 비교 |
| `DICTIONARY` | requested · recommended 포인트의 이름이 사전에 있음, 미분류 이름은 정확히 `unclassified_<매뉴얼 번호>` |
| `WRITE_ONLY` | 근거 행의 속성 W · 쓰기 fc(5 · 6 · 15 · 16)인데 `access=read`(쓰기 명령을 읽기 포인트로 둠), 또는 `access=write`인데 근거 행이 W가 아니거나 fc가 쓰기 명령이 아님. 쓰기 명령은 `access=write`로 프로파일에 목록만 남고(기본 차단, 형식 암호 검사 안 함) 실행은 허용 목록(운영 Agent · 제어 승인)으로만 |
| `DUPLICATE_ID` | 같은 표준 이름이 두 번 |
| `READ_BLOCK` | 묶음은 `[시작, 칸 수]`, 칸 수 1~124, `access=write`가 아니고 근거 행(쪽의 표 행)의 형식을 읽을 수 있는 모든 포인트가 어느 묶음 안에 있음 — 근거를 형식 암호 없이 줄여 초안이 뺀 포인트도 여기서 error |
| `REQUIRED` (review) | 필수 4개 값이 있음 — 매뉴얼에 평균 전류 · 전력이 없는 장비(EM24 SFA/SFB)가 있어 확인 필요로만 알림 |
| `CONTRADICTION` (review) | 같은 설정(`ManualFact.key`)이 매뉴얼 두 곳에서 다른 값 → 고르지 않고 "확인 필요" (예: 7쪽 19600 ↔ 12쪽 19200) |

### 6-3. 문서 살피기 (코드 100%)
- 확장자는 믿지 않고 파일 앞 바이트로 가른다: `%PDF-` → PDF, zip(`PK\x03\x04`)이고 openpyxl로 열리면 XLSX, UTF-8로 읽히면 CSV, 그 밖은 unknown.
- PDF: 쪽당 뽑히는 글자가 30개(`SCANNED_CHARS_PER_PAGE`) 미만이면 scanned_pdf, 아니면 text_pdf. text_pdf는 6-4 코드 추출로 표 줄을 세어 `tableRows` · `tablePages`를 정한다. 코드가 못 읽는 양식도 놓치지 않도록 모든 쪽에서 레지스터 표 후보를 찾아 `tablePages`에 더한다. 후보는 머리글(첫 줄)의 짧은 칸(24자 이하)에 번호 열쇠말(`REGISTER_WORDS`: register · address · addr · 주소 · 번지)이 있고 그 열(병합 칸 머리글은 한 칸 밀리므로 바로 옆 열도) 아래 숫자 칸이 2개 이상인 표이다. 후보 · 코드 쪽 다음 쪽부터 열 수 · 번호 열이 같거나 앞 두 열 중 하나가 번호(범위 `790 – 796` 포함)로 시작하는 줄이 2개 이상인 머리글 없는 표를 조건이 깨질 때까지 이어 붙인다.
- 큰 문서(표 쪽이 `LARGE_DOC_PAGES` = 24쪽보다 많음): 읽기 전용(속성 R · PR · 비어 있음) 줄에 표준 포인트 후보(6-7)가 있는 쪽과 코드가 못 읽은 후보 쪽만 AI로 다시 읽는다. 설정 · 제어 표(읽기/쓰기 줄만)만 있는 쪽은 프로파일에서 빠지고 `reasons`에 몇 쪽을 뺐는지 남긴다 (Rootech 157쪽 → 66쪽).
- 표 후보가 하나도 없으면: 표 선 없이 글로 적은 레지스터 줄(번호 뒤 60자 안에 자료형 이름, 쪽마다 2줄 이상)이 보이는 쪽을 AI 읽기 대상으로 하고, 그것도 없으면 AI로 읽지 않고 끝낸다 — BACnet 객체 표(머리글에 Object ID · Instance · Type)만 있으면 `bacnet_list`, 아니면 `unknown`(첫 두 쪽에 PICS · BIBB 말이 있으면 PICS로 적음). 파이프라인은 이 문서를 `UnreadableDocumentError`(사용자 안내 글, `unreadable_reason`)로 끝낸다.
- `tableRows`는 코드가 센 줄 수이고, 코드 줄이 없으면 null(모름)이다. 어느 규칙으로 정했는지 `reasons`에 적는다. 후보 쪽에서 AI만 찾은 줄은 대조에서 `code_missing`(확인 필요)이 된다 (6-5).
- 시트(XLSX · CSV): 시트마다 따로 앞 20줄(`HEADER_SCAN_ROWS`) 중 한 줄에 BACnet 객체 머리글(Object Type · Object Instance · Object Identifier · Object Name 등)이 2개 이상이면 bacnet_list. 아니면 XLSX는 excel, CSV는 unknown.
- 쪽 묶음: 표가 있는 쪽만 4쪽(`GROUP_SIZE`)씩 묶고, 다음 묶음은 앞 묶음의 마지막 쪽에서 시작한다 (예: 1~6쪽 → [1, 2, 3, 4] · [4, 5, 6]). 묶음은 쪽 번호 목록이라 표 없는 쪽은 사이에 끼지 않는다 (표가 1 · 10쪽에만 있으면 [1, 10]).
- 판별에 쓴 규칙과 숫자를 `reasons`에 남긴다.

### 6-4. PDF 코드 추출 · 쪽 파일 (코드 100%)
- 글자 띄어쓰기(`core/pdf_text.py`): pdfplumber는 글자 사이 틈이 3pt보다 넓을 때만 공백을 넣어, 작은 글꼴(8pt)로 좁게 찍은 문서는 `VoltageL1-N` · `Theaddressisthedata`처럼 붙어 나온다. 문서에서 고르게 고른 24쪽의 영문 낱말(2글자 이상) 평균 길이의 중앙값이 8(`GLUED_WORD_LEN`)을 넘으면(보통 5 안팎, 붙으면 11 이상) 그 문서만 틈을 글자 크기의 0.15배(`SPACE_RATIO`, `x_tolerance_ratio`)로 잰다. 표 칸 · 표 제목 · 쪽 글자 · 문서 살피기가 모두 같은 설정을 쓴다. 모든 문서에 비례 틈을 쓰면 한글 조사가 영문 · 숫자에서 떨어져(`register는` → `register 는`) 문장 규칙이 깨지므로 문서마다 정한다.
- 표 찾기: pdfplumber `find_tables()`(선 기준). 칸 상자로 병합 칸을 푼다(`core/table_cells.py`): 가로 병합(한 칸이 여러 열을 덮음 — Rootech는 머리글이 15열, 자료 줄이 3열씩 병합)은 가장 흔한 줄 모양으로 논리 열을 정해 접고, 세로 병합(한 칸이 여러 줄을 덮음 — EM24 `Value weight: Volt*10`이 전압 6줄에, GIMAC `EX Model만 지원 가능`이 고조파 줄들에)은 위 칸 값을 이어 받는다. 앞 쪽에서 이어지는 표는 앞 표의 마지막 줄에서 이어 받는다.
- 머리글: 칸마다 낱말 규칙(`header_field`)으로 칸 이름을 붙인다 — 번호 · 주소(REGISTER · 주소 · Modicon address · Physical address · Offset), 레지스터 수(Length (words) · Nr of registers), BYTE, 이름(REGISTER NAME · Parameter · Variable), 단위, 배율(Resolution · Scale · Multiplier · 배율), 형식(FORMAT · Data Type), 속성(속성 · Access · R/W · Permissions), 범위, 비고(Notes · Description · 비고), SWAP. 이름 · 단위를 한 칸에 적은 열(`VARIABLE ENG. UNIT`)은 이름으로 두고 단위는 표준화가 이름 앞에서 찾는다. 아는 칸이 3개 이상이고 번호 · 주소 열이 있으며 숫자뿐인 칸이 없는 줄을 머리글로 본다. 모르는 머리글(초기값)은 버린다. 이름 열이 없고 설명 열만 있으면 그 열이 이름이다.
- 번호 · 주소 열이 둘이면 앞 열이 register, 다음 열이 address(관계는 6-7 주소 체계가 정함). 다만 머리글 이름이 `Address | Register` 순서로 갈리면(앞 열은 주소 이름만, 뒤 열은 번호 이름만) 이름대로 둔다 — AI 읽기도 이름대로 적기 때문이다. 속성 머리글 `Action (R/W/WC)`처럼 괄호 안 `R/W`도 속성, `Size`는 레지스터 수(바이트 수면 6-7에서 확인 필요). 한 열뿐이면 머리글로 — Address · Offset은 0부터 센 통신 주소(address), Register · 번호 · 주소(GIMAC)는 매뉴얼 번호(register).
- Offset 표: 번호 열 머리글이 Offset이고 표 위 글에 기준 번호 문장(`시작 register는 11201` · `start register is …`)이 있으면 그 줄의 번호 = 기준 번호 + Offset(`TableRow.base`, 첫 모듈 기준). 문장이 없는 다음 Offset 표는 앞 기준 번호를 이어 쓴다.
- 표 제목(`TableRow.section`): 머리글 표 바로 위 두 줄. 이어지는 표는 앞 제목을 쓴다 (6-7 파생 값 판정에 씀).
- 머리글 없는 표는 바로 앞 머리글 · 제목 · 기준 번호를 이어 쓴다. 번호 · 주소 칸이 수(10진 · `h` · `0x` 16진 · 범위의 시작)인 줄만 표 줄로 센다. 칸 안 줄바꿈은 공백 하나로 바꾼다. 같은 파일은 한 번만 추출한다(Rootech 205쪽 약 10초).
- 쪽 파일: 쪽마다 `p{n}.png`(pypdfium2, 배율 2 = 144dpi) · `p{n}.txt`(pdfplumber 글자). pdfium 호출은 잠금으로 감싼다(스레드에 안전하지 않아 묶음을 동시에 읽으면 깨짐). `docKey`는 `[A-Za-z0-9_-]`만 받아 경로를 벗어나지 못하게 한다.

### 6-5. PDF AI 읽기 · 대조 (AI 읽기 + 코드 대조)
- 모델: `config/models.yaml`의 `reading`(Haiku) · `max_tokens` 16384. GIMAC 1쪽 출력이 7~9천 토큰이라 8192면 1쪽까지 나눠도 잘린다. temperature는 넣지 않는다(모델이 거절). 생각(adaptive thinking)은 끈다(`thinking: disabled` → Converse `additionalModelRequestFields`): 표를 옮겨 적는 일이라 옮긴 글은 같고, 숨은 생각 토큰이 출력을 약 3배로 늘린다(Rootech 108 · 109쪽 35줄: 출력 1.07만 → 0.36만 토큰, 61초 → 29초). 같은 모델을 쓰는 Excel 열 의미 묻기는 판단이라 생각을 켠 채로 묻는다(끄면 AcuRev 5시트에서 `Block / Function` 열을 번호 열로 골라 시트를 통째로 놓쳤다).
- 입력: 묶음의 쪽(표가 있는 쪽)만 순서대로 담은 PDF(pypdfium2)를 `document` 블록(`format=pdf`, 이름 `pages-{쪽}-{쪽}…`)으로, 지시는 system 프롬프트(`SYSTEM`, 코드 안 템플릿)로 보낸다. 문서 속 글은 자료로만 보라고 적는다. 코드 추출이 버리는 "초기값" 열(GIMAC 6쪽)은 AI에게도 옮기지 말라고(note에 넣지 말라고) 적어 두 읽기의 열 처리를 맞춘다. 열 경계 규칙도 적는다: unit 글자를 name에 붙이지 않고, access(R · W · RW)와 swap(O · X)은 서로 다른 열이다 (가끔 한 쪽 전체에서 `C상전류 3고조파A`처럼 단위가 이름에 붙거나 access `RO` · swap 빈칸으로 합쳐짐).
- 출력 틀(`AI_SCHEMA`): `{rows: [{page, register, address, byte, words, name, range, unit, scale, format, access, swap, note}]}`, 모든 칸 필수 · 글자(빈 칸은 ""), 모든 객체 `additionalProperties: false`. page는 첨부 문서 안 쪽 번호(i)이고 코드가 묶음의 i번째 원본 쪽으로 바꾼다. AI 줄의 `row`는 그 답 안에서 원본 쪽의 몇 번째 줄인지(1부터)이다.
- 틀 검사(코드): JSON 객체 · 칸 이름과 형식(pydantic) · page가 첨부 쪽 범위 안. 실패하면 오류를 붙여 1번만 다시 묻고, 또 실패하면 그 묶음의 쪽을 `failedPages`로 두고 그 쪽 코드 줄을 `ai_failed`로 표시한다.
- 출력 잘림: `stopReason=max_tokens`면 묶음을 2쪽씩, 그래도 잘리면 1쪽씩 나눠 다시 보낸다. 1쪽도 잘리면 그 쪽은 실패이다.
- 건너뛴 쪽: 여러 쪽 묶음의 답이 코드 줄보다 적고 코드가 줄을 찾은 쪽에 AI 줄이 하나도 없으면(첫 쪽만 옮겨 적고 끝냄) 그 쪽만 따로 다시 묻는다. 병합 칸 글은 걸친 줄마다 같은 글을 적으라고 지시해 코드의 세로 병합 이어 받기와 맞춘다.
- 겹친 쪽(앞 묶음의 마지막 쪽, `merge_page`): 두 묶음이 같은 쪽을 읽으면 그 쪽의 줄을 쪽 안 순서대로 먼저 줄 전체 칸으로, 남은 구간은 번호로 맞댄다(difflib). 번호로 맞대어진 줄은 앞 묶음 것 한 줄만 남기고, 두 읽기가 다른 칸은 그 줄의 mismatches에 `reread:<칸>`으로 남긴다(확인 필요). 앞 묶음이 놓치고 뒤 묶음만 찾은 줄처럼 번호가 한쪽에만 있는 줄은 그 자리에 더하고, `row`(쪽 안 위치)를 다시 매긴다. 앞 묶음에서 실패한 쪽이면 뒤 묶음의 줄을 그대로 쓴다.
- 쪽 다시 읽기(`retriedPages`): 코드 줄이 있는 쪽(글자 PDF)에서 같은 칸이 그 쪽 코드 줄의 절반 넘게 다르면 쪽 전체 열 경계 오류로 보고, 그 쪽만 1쪽 단독으로 **한 번** 다시 읽어 코드와 덜 다른 읽기(불일치 수가 적은 쪽)를 쓴다. 더 반복하지 않고, 다시 읽은 쪽은 `retriedPages`에 남긴다. 코드 줄이 없는 쪽(스캔 PDF · 아는 머리글이 없는 표)에는 하지 않는다.
- 대조(코드 100%): 번호로 일대일 짝을 짓고 칸마다 비교한다. 같은 번호가 여러 줄이면 먼저 같은 쪽 줄끼리 앞에서부터 짝짓고, 남은 줄끼리 쪽과 상관없이 짝짓는다(쪽이 다르면 `page` 불일치). 짝이 없는 AI 줄(번호가 빈 줄 포함)은 `code_missing`이다. 코드 추출이 머리글을 몰라 표 줄을 못 뽑은 쪽(6-3)은 AI 줄이 모두 `code_missing`(확인 필요)이 된다. 쪽 묶음이 비면 빈 결과 대신 오류(ValueError)를 낸다. 비교 전에 공백을 모두 빼고 `-`는 빈 칸, `～ 〜`는 `~`, `˚`는 `°`, 둥근 따옴표는 곧은 따옴표, `–`는 `-`로 맞추고 대소문자를 무시하며, 낱말 순서만 다른 칸(`∑ V L-N` · `V L-N ∑`)은 같은 칸으로 본다. 칸 배치가 코드와 다른 AI 줄은 그 쪽 코드 줄에 맞춘다 — 한 열 표에서 번호를 다른 칸(register ↔ address)에 적은 줄, 두 번호 열을 반대로 적은 쪽(바꾸면 맞는 줄이 더 많음, `crossed`), 코드가 이름으로 둔 설명 열(이름 열 없는 표)을 note에 적은 줄(겹친 쪽을 합치기 전에 맞춤). 같은 글을 다른 칸으로 옮긴 AI 줄은 같은 읽기로 본다(`_same_field`) — 단위 열이 없는 표의 이름 · 설명 속 단위(`V L1-N` · `단위: V`)를 unit에, 비고의 배율 문장(`Value weight: Volt*10`)을 scale에 옮긴 것, 속성 열이 없는 표에 읽기(`R`)를 적은 것(속성이 없으면 읽기로 봄). 쓰기 속성(`RW` · `W`)이나 다른 글은 불일치이다. 생각을 끈 읽기는 이렇게 칸을 채워 넣는 일이 늘어 이 규칙이 없으면 EM24 대조 불일치가 19 → 65줄로 는다(규칙 뒤 37줄). 그리고 AI 줄에도 그 쪽의 표 제목 · 기준 번호를 붙인다. 하나라도 다르면 "확인 필요"(`needsReview`)이다.

### 6-6. Excel 읽기 (셀은 코드, 열 의미만 AI)
- 표 찾기(코드, `core/sheet_tables.py`): 셀 값은 `data_only`(수식 결과)로 읽고, 정수인 실수(3002.0)는 정수 글자로 쓴다. 병합을 푼 값(덮인 칸마다 같은 값)과 원래 값(왼쪽 위 칸만)을 함께 본다. 시트마다 앞 20줄(`HEADER_SCAN_ROWS`)에서 첫 머리글을 찾는다.
  - 머리글: 서로 다른 글자 칸 3개 이상, 숫자 칸은 1/5 이하(ABB M4M 제품 열 머리 "32").
  - 자료 줄: 머리글이 있는 열에 수 · 주소 칸(10진 · 소수 · `0x` · 뒤 `h` · 범위 `4000H-4001H` · `16384-16385`)이 있는 줄. 머리글 바로 아래(빈 줄은 건너뜀)에 자료 줄이 와야 한다.
  - 여러 줄 머리글: 머리글과 자료 줄 사이에 글자 줄이 2줄(`MAX_SUB_HEADER_ROWS`)까지 올 수 있다. 원래 칸이 머리글보다 적은 줄만 하위 머리글로 보고(Acuvim `Parameter Mode` 아래 `Primary Mode | Secondary Mode`), 열마다 위아래 글을 ` / `로 잇는다(`Parameter Mode / Primary Mode`). 칸이 같거나 많은 줄이 오면 위 줄은 제목 · 문서 정보라 머리글이 아니다. 한 값이 줄 전체를 덮은 병합 제목 줄(`Va/Vab Harmonics`)은 머리글에 넣지 않는다.
  - 좌우로 붙은 표: 머리글 칸이 빈 열로 나뉘고 구간 둘 이상이 각각 표(위 조건)이면 구간마다 따로 표로 읽는다(Acuvim `Voltage Amplitude & Phase` — 진폭 표 | 위상각 표). 아니면 시트 전체 폭의 표 하나.
  - 표 안 소제목: 번호 칸이 수가 아닌 줄 중 한 값뿐인 줄(`MIN` · `Ia Harmonics`)은 다음 줄들의 표 제목에 `시트 이름 / 소제목`으로 붙는다 (6-7 파생 값 판정).
- 열 의미(AI, `reading` 모델): 머리글과 자료가 시작하는 줄부터 5줄(`SAMPLE_ROWS`)을 `<document>`로 감싸 보내고, 구조화 출력 `{columns: {칸: 열 번호}}`(0부터, 없으면 -1)를 받는다. 칸은 PDF와 같은 `FIELDS`이다. byte는 바이트 수 열만 받는다 (레지스터 · 워드 수 열은 -1).
- 틀 검사(코드): 칸 전부 · 열 번호가 범위 안 · 한 열은 한 칸에만 · name과 register(또는 address)는 필수. 실패하면 오류를 붙여 1번만 다시 묻고, 또 실패하면 `aiFailed=true` · 줄 없음으로 돌려준다.
- 병합 칸: 왼쪽 위 칸만 값이 있는 병합 칸(AcuRev 블록 이름 `(0x03 Read)`)은 덮인 칸마다 같은 값을 채운다(`fill_merged`).
- 셀 옮기기(코드): 번호 열(register, 없으면 address)이 수(10진 · `0x` · 뒤 `h` · 범위 `4000H-4001H`의 시작 · A~F가 든 16진)인 줄만 표 줄로 옮기고, 번호는 원문 그대로 둔다. 시트 이름(+ 표 안 소제목)은 표 제목(`section`)이다. 칸에 안 맞는 열(예: Size · Scale)의 값은 `머리글: 값`으로 `note`에 붙여 버리지 않는다.

- 여러 시트: 표를 시트로 나눈 매뉴얼(AcuRev: 실시간 값 · 전력량 · 최대/최소 …)을 위해 머리글이 있는 **모든 시트**를 읽는다. 시트마다 열 의미를 묻고, 번호 열을 못 정한 시트(표지 · 형식표)는 건너뛴다. 머리글 칸에 숫자가 1/5 이하로 섞여도(ABB M4M 제품 열 머리 "32") 머리글로 보고, 머리글보다 칸이 적은 하위 머리글 줄 한 줄은 건너뛴다. `sheets`(시트 번호 → 이름)는 근거 위치 `sheet`로 job_points에 남는다.
- 자료형 표기(`canonical_format` → `notation.parse_type`): `Unsigned Long` → UINT32, `Signed Long ( S )` → INT32, `Float` → FLOAT32, `Word` → UINT16, `INT16U` → UINT16, `Double` → FLOAT64. 크기를 모르는 `Unsigned` · `Signed`는 같은 줄의 레지스터 수(1 · 2 · 4)로 16 · 32 · 64bit. 원문은 비고(`형식 원문: …`)에 남긴다.
- 열 의미 칸에 `words`(값 하나의 레지스터 수)와 `scale`(배율 · Resolution)이 있다.

### 6-7. 표준화 (`standardize`, AI 선택 — 정해진 보기 안에서만)
- 주소 체계(`core/addressing.py`): 줄들의 다수결로 문서의 두 번호 · 주소 열의 관계를 정한다 — Modicon(번호 = 주소 + 첫 번호, 접두가 있는 10001 이상 번호만 표로 셈 · GIMAC 30001/0 · EM24 300001/0000h), 같은 주소의 16진 · 10진(ABB `Register (Hex)` 5000 = `Reg (Dec)` 20480, AcuRev 2000H = 8192), 번호 = 주소 + 1. 열의 진법은 그 쪽(시트) 같은 열의 다른 칸 표기(`h` · `0x` · A~F)로 정해, Excel이 숫자로 저장한 `5000`도 16진 열이면 16진이다. 두 열 관계가 Modicon이 아니면 읽기 명령(fc)은 문서 규칙에서 온다.
- 문서 번호 체계(`core/numbering.py`): 번호 · 주소 한쪽만 있는 표는 문서의 읽기 명령 글(`0x03 Read` · `holding register` · `function code 04` …, 한쪽이 다른 쪽의 2배 이상일 때만)과 번호 문장으로 정한다.
  - 1부터 센다는 문장(`ONE_BASED`): `register에서 1을 빼서` · `address = register - 1` · `register = address + 1` · `1-based`. `Values ranging from +1 to -1`처럼 `-1`만 있는 글은 아니다.
  - 0부터라는 문장(`ZERO_BASED`): `0-based` · `address is the data used in the Modbus frame` · `PDU address` · `주소는 0부터`.
  - 표 단서: 번호만 있는 줄에 0번이 있으면 그 쪽(시트)의 번호 열은 1부터일 수 없어 0부터 센 주소로 본다(확인 필요). 다른 쪽 · 시트의 표에는 옮기지 않는다(개요 시트의 `Start Address 0`이 본 표를 바꾸지 않게). 머리글 이름은 6-4대로 `Register` · `번호`는 번호, `Address` · `Offset`은 주소이다.
  - 문장이 없으면 가정한다: 읽기 명령은 3번(보관), 번호 열은 Modbus 관례(주소 = 번호 − 1), 주소 열은 그대로. 읽기 명령 문장과 그 열의 문장(번호 열이면 1부터, 주소 열이면 0부터)이 모두 있으면 문서로 확인한 것이라(`Numbering.documents`) 그 줄은 확인 필요가 아니고, 하나라도 가정이면 확인 필요이다. 어느 쪽이든 근거(쪽 · 원문 또는 "가정")를 현장 확인 항목에 남긴다.
- 워드 순서(`notation.document_word_order`): 2워드 이상 값은 문서의 워드 순서 문장(`word order is LSW-> MSW` → CDAB, `Big-Endian` · `상위 word가 낮은 주소` · `high-order register first` → ABCD)으로 정한다. 앞 2줄 안에 워드 · 레지스터 말이 있어야 하고, 바이트 순서 문장(MSB/LSB) · 설정 보기 목록 줄(`0: Big endian`)은 보지 않으며, 문장이 서로 다르면 정하지 않는다. 정했으면 근거를, 없으면 ABCD 가정을 현장 확인 항목에 남긴다(SWAP 열이 있는 표는 6-9 SWAP 항목).
- 표기 해석(`core/notation.py`): 자료형(`UINT 16` · `Int32` · `IEEE754 SP` · 크기는 레지스터 수로, 한 글자 오타 `Foat32`는 가장 가까운 이름으로 고치고 확인 필요), 속성(`R` · `RO` · `PR` = 읽기, `RW` · `PRW` = 읽기/쓰기, `W` · `PW` = 쓰기 전용), 배율(`Value weight: Volt*10` → 0.1, `Resolution 0.01` · 배율 칸의 수 → 그 수, 값 기호(`R` · `Rx` · `Raw`)로 시작하는 식 `U=Rx*(PT1/PT2)/10` · `P=[Rx*(PT1/PT2)*(CT1/CT2)]/1000` · `Rx/10` → 곱 · 나눗셈 · 괄호만 계산, PT/CT 비율은 1:1 가정이라 확인 필요, 식 꼴이 아니면 다른 표기로), 설명 글의 단위(`단위: kW` · `Unit: V`), 이름 앞 단위(`V L1-N` · `kWh(+) TOT`).
- 단위 표기(`dictionary.yaml aliases`): Volt · Watt · VAr · kvarh · No unit · `---` · `—` 등 → 사전 단위(빈 글자 = 단위 없음), mA · mV · mHz · MW · MWh 변환, `kWh(+)` · `Volt*10`의 부호 · 배율 표시는 떼고 봄. 단위는 단위 칸 → 설명 글 → 이름 앞 → 배율 표기 순으로 찾는다(`row_unit`).
- 파생 값(`qualifiers` · `match`): 디멘드 · 최대 · 최소 · THD · 고조파 말이 줄 이름 **또는 표 제목**(PDF 표 위 글 · Excel 시트 이름 · 시트 안 소제목 — AcuRev `Max Min` 시트)에 있으면 같은 말을 가진 포인트(`max_demand_w`)만 후보.
- 일부 · 다른 값(`partial`): 요금제(Tariff · TOU · 요금) · 구간(Interval) · 사분면(Quadrant) · 조건부 · 예측 · 피크 · 지난 기간(previous · last · 지난 · 전월) · 기본파(fundamental) · 변위 역률(displacement) · 불평형 · lagging · leading · 이동 평균(moving) 말이 **줄 이름**에 있으면 후보가 없다. 표 제목은 보지 않는다 — PDF 표 위 글은 설명 문장일 수 있다(Rootech `이 map은 선택한 aggregation 구간에 대한 … 전압 계측 데이터` 아래가 바로 상전압 표). 요금제별 값만 있는 문서(PAC3200 `Active Energy Import Tariff 1`)는 누적 전력량을 비워 둔다(요금제 하나를 합계로 고르지 않음).
- 확신 조건(`confirm`): 평균 전압 · 평균 전류는 이름 · 설명에 평균 말(평균 · avg · average · mean), 누적 전력량은 수전 말(import · imp · 수전 · 순방향 · forward · into load · (+))이 없으면 그 이름을 골라도 확인 필요 (`Total Current`를 평균 전류로, `∑ V L-N`을 평균 전압으로 확신하지 않게).
- 제조사 · 모델(`core/identity.py`): 작업 `device`에 없으면 장치 식별 표(제조사 명 · Product Name 따옴표 값)를 코드가 찾고, 없으면 AI가 쪽 글자 안에서 고름(답이 그 쪽에 실제로 있어야 받음). 문서 어디에도 제조사 이름이 없으면(모델 이름만 적힌 맵) 제조사는 비우고 모델만 받는다.
- 입력 줄: RowCheck면 코드 추출(`codeRead`)을, 없으면 AI 읽기(`aiRead`)를 쓴다. 번호 · 주소 칸이 모두 없는 줄 · 예약 칸(이름이 Reserved · 이름 없이 비고가 Reserved) · 맵 요약 · 배열 범위 줄(`11101 – 11200`처럼 범위가 자료형 칸 수보다 길거나 자료형이 없음) · 앞 줄이 이미 차지한 칸과 겹치는 줄(같은 번호 · 같은 기준 번호를 쓰는 다른 모드 표)은 `skipped`. 주소 체계로 정하지 못한 줄은 `unconfirmed`에 사유와 함께 남기고 Point를 만들지 않는다.
- 후보 좁히기(코드, `candidates`): 순서대로
  1. 쓰기 전용 줄 · 자료형을 정하지 못한 줄(STRING · F040 · 형식 없음 — `row_type`) · 값 여러 개를 담은 줄(레지스터 수가 자료형 칸 수보다 큼)은 후보 없음 → 미분류.
  2. 단위: 매뉴얼 단위를 화면 단위로 바꾼 뒤(W → kW 등, 6-1 변환) 그 단위의 사전 포인트. 모르는 단위(예: 회 · F / R)면 사전 한글 이름이 줄 이름과 같은(공백 무시) 것만, 단위가 없으면 사전 전체.
  3. 이름: 남은 후보 중 사전 한글 이름이 줄 이름 안에 들어 있는 것이 있으면 그것만 (예: "TOTAL 유효전력" → 유효전력). 단위가 없는 줄은 한글 이름 → 양 낱말(`names`: 역률 `power factor` · `pf`, 주파수 `frequency`, 전압 `voltage`, 전류 `current`)이 든 포인트 → 사전 전체 순.
  4. 상: 줄 이름의 상(`A상` · `AB상` · `Phase B` · `Phase 1` · `L1` · `L1-L2` · `L1-2` · `Line voltage 1-2` · `Va-b` · `A-N` · `Line AB` · `Line Voltage AB` · `Van` · `Vab` · `U12` · `Ia` · `IL1` · 따로 선 `a` · `B`(`Current a` · `Power Factor A Lagging`), 괄호 안 글은 빼고, 이름에 없으면 설명 글)과 사전 한글 이름의 상이 같은 것만 (상이 없으면 합계 · 평균만). `Va-b`는 A가 아니라 AB이다. 중성선 · 접지 전류(`Neutral current` · `Current N` · `Current G`)는 상 N이라 후보가 없다(평균 전류로 붙지 않게).
  5. 방향(`direction`): 이름 · 설명에 송전 말(`EXPORT_WORDS`: export · exp · reverse · generated · to grid · out of load · 역방향 · 송전 · (-))만 있으면 export 포인트만, 수전 말(`IMPORT_WORDS`: import · imp · forward · into load · 순방향 · 수전 · (+))만 있으면 export를 뺌. 둘 다면 이름의 말로 정하고, 그래도 둘 다이거나 뜻이 문서마다 반대인 말(`EITHER_WORDS`: delivered · received — ANSI는 received = 송전, 한국어 번역은 Received = 수전)뿐이면 두 방향 다 후보(후보 둘 → 확인 필요). 방향 말이 없으면 export를 뺌.
- AI 선택(`interpret` 모델 = Sonnet, temperature 없음): 후보가 있는 줄만 `<document>`로 감싸 `{row, name, unit, range, note(200자), section, candidates}`를 보낸다. 지시에 파생 값 표 · 합계와 평균 · Net/Sum 전력량 · 평균 전압은 상전압 평균 먼저를 적는다. 출력 틀은 `{choices: [{row, pointId}]}`이고 `pointId`의 enum은 사전 전체 이름 + `unmapped`이다(모든 요청이 같은 틀이라 문법 컴파일 캐시를 씀). 코드가 답을 줄별로 모으기 전에 요청한 줄마다 답이 정확히 하나(빠짐 · 중복 없음)이고 그 줄의 보기(+ `unmapped`) 안인지 검사하고, 아니면 오류를 붙여 1번만 다시 묻는다. 또 실패하면 그 묶음의 줄은 미분류 · 확인 필요(`ai_failed`)이다.
- 같은 이름을 고른 여러 줄(`_winners`): 여러 시트 · 표가 같은 값을 다시 적는 문서(Acuvim FLOAT · INT 시트 · 고속 · 집계 시트)는 AI가 같은 표준 이름을 여러 줄에 고른다. 그 이름은 한 줄만 갖는다 — 뒤로 미룰 말(`avoid`, 평균 전압의 `L-L` · `line voltage` · `선간` · `Vll`)이 없는 줄 → 확신 말(`confirm`)이 있는 줄 → 읽기 전용(R/W 설정값이 아님) 줄 → 문서 앞 줄 순. 나머지 줄은 미분류 · 확인 필요이고, 둘 이상이 고른 이름은 어느 줄이 맞는지 표만으로 정할 수 없어 남긴 줄도 확인 필요이다. AI가 고른 순서와 무관하게 같은 답이 나온다.
- 칸 차지(`_claim_cells`): 칸(주소 공간 · 주소)이 겹치는 줄 중 자료형을 아는 줄이 먼저 칸을 차지하고, 같은 무리 안에서는 앞 줄이 먼저다 (개요 시트의 블록 시작 주소 줄이 실제 값 줄을 밀어내지 않게). 밀린 줄은 `skipped`.
- Point 만들기(코드):
  - `pointId` · `labelKo` · `unit`: 고른 사전 포인트의 값. 미분류는 `unclassified_<번호>` · 매뉴얼 이름 · 화면 단위(변환이 있으면 바꾼 단위, 없으면 매뉴얼 단위 그대로).
  - `kind`: `requested`(인자로 받은 요청 이름) · `recommended`(그 밖의 매핑) · `unclassified`.
  - `source`: 주소 체계로 정한 번호 · 주소 · fc(쓰기 전용은 쓰기 fc, 문서에 번호가 없으면 주소로 만든 Modicon 번호), 자료형(`row_type` — 형식표 `FORMAT_TYPES`, 일반 표기, 64bit 포함), 칸 수 = 자료형의 칸 수(자료형을 정하지 못하면 짓지 않고 칸 수만 레지스터 수 · BYTE대로, 원래 칸 `uint16` · 확인 필요), `wordOrder`는 2칸 이상이면 문서 워드 순서(없으면 `ABCD`), 1칸은 `ABCD`.
  - `transform.expr`: 비고에 Giga 카운터(30531)가 있으면 `raw + giga * 1e9`, 단위 변환 × 배율(`row_scale` — 배율 칸 → 단위 칸 `Volt*10` → 비고)이 1이 아니면 곱한다 (`raw * 0.1` · `(raw + giga * 1e9) * 0.001`). 입력 `giga`는 비고의 카운터 번호에서, 비고가 없는 포인트는 문서에서 처음 나온 카운터로 자리만 채운다(10절).
  - `bacnet`: `analog-input`, instance는 1부터 차례, 단위는 사전의 BACnet 단위(없으면 `no-units`).
  - `evidence`: 쪽 · 쪽 안 줄 번호 · 표 줄의 칸 글자를 순서대로 공백으로 이은 원문. `range`: 범위 글자의 가장 작은 수 · 큰 수(`k` · `M` · `G` 배율), 수가 없으면 `[]`. `access`: 속성 W면 write, 그 밖은 read. `requires`(지원 조건): 비고에 "EX Model"이 있으면 `{"model": "EX"}`, 아니면 null. 모델 조건은 포인트의 확인 필요가 아니라 프로파일 현장 확인 항목 한 줄로 남긴다(6-9).
  - `confidence=review`(확인 필요, 코드 규칙만): 후보 2개 이상 · 두 번 읽기 불일치(`needsReview`) · 자료형을 모르거나 오타를 고침 · 레지스터 수와 칸 수가 다름 · Giga 합산(10⁹ 가정) · PT/CT 1:1 가정 배율 · 가정이 섞인 주소 체계(읽기 명령 · 번호 문장이 없음) · 확신 조건(`confirm`) 말 없음 · AI 실패 · 다른 줄도 같은 이름을 고름(남긴 줄과 밀린 줄 모두, 밀린 줄은 미분류). 그 밖은 high.

### 6-8. 읽기 묶음 (`read_blocks`, 코드 100%)
- 대상: `access=read`이고 fc가 쓰기 명령(5 · 6 · 15 · 16)이 아니며 근거의 형식을 읽을 수 있는(`readable_format` — GIMAC 꼴은 형식 암호가 하나이고 형식표에 있음, 그 밖은 근거의 자료형이 하나이고 포인트 자료형 · 칸 수와 같음) 포인트(STRING · F040 · F041 · 형식 누락은 미분류 · review로 목록에만). 쓰기 전용은 묶음에 넣지 않는다(프로파일 `points`에는 `access=write`로 남음, 6-9).
- (fc, 지원 조건 `requires.model`)마다 따로 묶는다. 한 묶음 안의 포인트는 fc와 지원 조건이 모두 같다. EX 전용(`requires={"model": "EX"}`, 6-7) 칸이 섞인 묶음은 기본 모델에서 통째로 거절될 수 있어 나눈다. 같은 주소라도 fc가 다르면(입력 30001 · 유지 40001 = 둘 다 0번) 다른 묶음이다.
- 게이트웨이는 묶음의 읽기 명령(fc)을 그 안 포인트의 `source.fc`에서, 읽을지 여부를 `requires`에서 정한다.
- 묶음 안에서는 주소 순으로, 다음 포인트가 앞 칸에 바로 잇거나 겹치고 합친 길이가 `max_read` 이하면 같은 묶음, 아니면 새 묶음이다. 칸이 끊긴 곳은 건너뛰지 않는다(없는 번호를 읽지 않음). `max_read`는 1~124(`validate.MAX_READ`, 기본 124)만 받고 밖이면 ValueError, 더 작은 한도(예: Eastron 80칸)는 그대로 쓴다.
- 결과는 `[시작 주소, 칸 수]`를 (fc, 시작 주소) 순으로. GIMAC 40줄: `[0, 44]` · `[44, 22]`(EX) · `[521, 5]` · `[530, 3]` · `[533, 1]`(EX).

### 6-9. 프로파일 초안 (`generate_profile`, 코드 100%)
- 입력: Point 목록 · `profile_id` · `source_doc_hash` · `device` · `connection` · 쪽 글자(`pages`, 규칙 검사용) · 매뉴얼 기본값(`defaults`, 계약 ManualDefaults) · 모순 검사 재료(`facts`) · `site_checks`.
- 입력 포인트를 모두 `points`에 담는다. 쓰기 명령(`access=write`)도 목록으로 남아, 제어 승인 때 허용 목록 검사(프로파일 `access=write` + 차단 목록)가 본다. `readBlocks`는 6-8로 읽을 포인트만 계산한다. `schemaVersion=1.0`, `createdAt`은 주지 않으면 지금(UTC).
- 지원 조건: `requires.model`이 있는 포인트가 있고 호출하는 쪽이 그 모델 확인 항목을 주지 않았으면 `siteChecks`에 "지원 조건 — 아래 포인트는 EX 모델에서만 읽음 …"(`MODEL_CHECK`, 대상 수 · 예시)을 모델마다 한 줄 더한다. 포인트마다 확인 필요로 올리지 않는다(GIMAC 고조파 243줄).
- 현장 확인(SWAP): 읽을 2칸 이상 포인트 중 근거의 SWAP 칸이 O인 것이 있으면, 호출하는 쪽이 SWAP 항목을 주지 않았을 때 `siteChecks`에 "두 칸 순서(SWAP) 실제 설정 — wordOrder ABCD는 가정 …"(대상 수 · 예시)을 더한다(`swap_points`). SWAP X · 1칸 포인트는 대상이 아니다.
- 연결: 전송 방식에 `rtu`가 들어 있고 `baud` · `parity`가 비었으면 매뉴얼 기본값으로 채운다. 사람이 준 값은 바꾸지 않는다.
- 만든 초안에 `validate_profile`을 바로 돌려 `issues`로 함께 돌려준다 (고치지 않음).

### 6-10. 파이프라인 단계 · 로컬 실행기 (`pipeline/`, 코드 100%)

단계 순서 · 단계마다 쓰는 칸 · PipelineInput · StepOutput · Fail 입력 · `dryRun` · 로컬 실행기(I7)는 [pipeline.md](../pipeline.md). 여기에는 읽기에 걸린 규칙만 적는다.

- ParsePages 묶음 나누기: 묶음 목록은 extract.json(inspection.pageGroups)에만 두고 메시지로 넘기지 않는다. parse 호출은 묶음 하나에 `claimedAt`(읽는 중)을 If-Match로 적어 가져가고(`pipeline/claims.py`의 `claim_group`), 읽은 뒤 그 자리에 줄 · 실패 쪽을 쓴다. 그래서 Map이 몇 번 동시에 부르든(최대 4) 묶음마다 한 번만 읽고 서로 덮지 않는다. 읽다 실패하면 표시를 풀고 오류를 올리고(재시도가 다시 가져감), `CLAIM_S`(960초 — 묶음을 가져가는 parse · standardize Lambda 제한 900초보다 김, `tests/contract/test_pipeline_limits.py`가 infra 값과 비교)보다 오래된 표시는 끊긴 호출로 보고 다시 가져간다.
- Lambda 남은 시간이 `GROUP_BUDGET_S`(240초)보다 적으면 새 묶음을 가져가지 않고 passed=false로 끝내고, Standardize가 남은 묶음 · 대조를 이어 한다. 그래도 끝나지 않으면 "문서를 나눠 올려 달라"는 오류로 끝난다.
- 대조는 묶음이 모두 모인 뒤 대조 실행권(`combining`, 같은 If-Match · `CLAIM_S` 규칙)을 가져간 한 호출만 하고 결과(parse)를 쓴다. 그 호출이 대조하다 실패하면 실행권을 풀고 오류를 올려 재시도가 다시 가져간다.
- Excel은 묶음 하나(`parse_excel_manual`)로 읽는다. Inspect가 시트 글자(앞 3000줄)를 `pages/{docKey}/p{시트 번호}.txt`로 남겨 Agent가 근거로 읽는다.
- 작업 토큰 상한: Bedrock 호출(읽기 · 대조 · 표준 매핑 · 제조사 찾기) 전에 작업 `tokens`의 입력 + 출력이 500만(`JOB_TOKEN_LIMIT`)을 넘었으면 `TokenBudgetError`로 멈춘다(`pipeline/metering.py`의 `metered`).
- Standardize는 표준 포인트를 하나도 만들지 못하면(프로토콜 설명서 · 설정 표만 있는 문서) `UnreadableDocumentError`로 끝낸다. 작업에 제조사 · 모델이 없으면 매뉴얼에서 찾아(6-7) extract.json `identity`에 두고, Generate가 그 근거를 현장 확인 항목으로 더한다.
- Validate는 걸린 포인트를 job_points에서 `confidence=review`로 올리고, 수리 뒤면 Generate가 읽는 수리 초안에도 같은 값을 쓴다. `CONTRADICTION`만 작업 `conflicts`(`{text, pages}`)로 남긴다.

## 7. 실패 · 재시도 · 비용

- Throttling 재시도는 boto3 adaptive(최대 3번, `core/bedrock.py`) 한 곳에서만 한다. 틀 검사 재질문(1번) · 출력 잘림 나누기 · 쪽 다시 읽기(열 경계 오류 의심 쪽마다 1쪽 단독 1번)는 6-5대로이다.
- 쪽 다시 읽기는 호출을 늘린다(의심 쪽마다 1번, 1쪽 출력 7~9천 토큰 · 30~40초, GIMAC 기준). GIMAC에서는 2쪽 묶음 읽기의 약 20%에서 한 쪽 전체 열 경계 오류가 났다.
- 호출마다 JSON 한 줄(step · modelId · 토큰 4종 · latencyMs · stopReason · schemaOk)을 로그로 남긴다.

- 파이프라인 단계의 예외는 그대로 올라가 Step Functions Catch → fail 단계가 작업을 failed로 둔다(수리 중이면 needs_human). 읽을 수 없는 문서(스캔 PDF · BACnet 목록만 · 레지스터 표 없음 · 표준 측정값을 하나도 못 찾음)는 `UnreadableDocumentError`와 사용자 안내 글(어떤 문서를 올려야 하는지)로 끝난다. 원본 · 작업이 없음, 핵심 값 4개가 하나도 없는 초안도 이 길이다(일부만 없으면 있는 것만 시험).

- ParsePages의 토큰은 단계가 Bedrock 클라이언트를 감싸(`_Meter`) Converse 응답의 usage를 센다(core는 사용량을 돌려주지 않음). 읽다 실패해도 이미 쓴 토큰과 오류 줄은 남긴다.

- 호출 기록 칸 · 작업 비용 · 기록하지 않는 것은 [architecture.md 5 · 8절](../architecture.md#5-로그--ai-호출-기록--비용).

## 8. 시간 · 비용 한도

- 단계 Lambda 제한 시간 · 문서 크기 · 작업 토큰 상한은 [pipeline.md](../pipeline.md#상태-기계)의 한도 표. 그 밖의 한도 값은 정리하지 않았다.

## 9. 시험

- `tests/unit/test_validate.py`: GIMAC 40줄이 검사를 통과하고, 일부러 망가뜨린 사본(`BROKEN`)이 각 검사에 걸림. 쪽 글자 없이 부르면 통과가 아니고, 근거를 줄여 인용해도(형식 암호만 · 이름만) 쪽의 표 행으로 자료형 · Giga 합산 · 단위 변환 · 쓰기 전용을 잡고(쓰기 명령을 `access=write`로 두면 통과, 읽기 묶음 밖이어도 됨), 형식을 확인할 수 없는 행은 `FORMAT`에 걸림. 잘못된 배율(`raw * 10.001`) · Giga 배율 · 지원하지 않는 식 · 미분류 임의 이름도 잡음. `AUTOBRIDGE_GIMAC_PDF`(원본 PDF 경로)가 있으면 근거 원문을 실제 PDF 1 · 5 · 6쪽 글자와 대조한다(없으면 건너뜀, CI는 근거 줄로 만든 합성 쪽 글자). 형식표에 없는 형식의 미분류 포인트는 FORMAT review · 묶음 밖이어도 통과(표준 이름이면 error), 줄바꿈된 범위(31003) · 다음 줄에 걸친 비고와 빠진 초기값(41004)의 행 묶음 근거는 찾고 지어낸 낱말 · 이웃 줄 이름은 못 찾음.
- `tests/unit/test_gimac_draft.py`: fixture 40줄 + 실제 5쪽(30521~) · 6쪽의 쪽 글자와 코드 추출 표 줄(`tests/fixtures/gimac_p5_6.json`)과 사전 이름 · 단위가 맞는 F040 줄(합성 41025 "주파수" Hz)을 가짜 표준화 응답으로 초안까지 만들면 규칙 검사 error 0, F040 줄은 AI에 보내지 않고 미분류, review는 읽지 않는 13칸(STRING 8 · F040 2 · F041 3)의 FORMAT만이고 그 칸은 읽기 묶음 밖. 주파수 줄의 형식을 F004 · 누락 · F040으로 바꾸면 F004만 읽기 묶음에 들고 나머지는 미분류 · FORMAT review, 근거를 형식 암호 없이 줄인 포인트는 READ_BLOCK error.
- `tests/unit/test_excel_standardize.py`: `parse_excel_manual` → `standardize` → `generate_profile(cells=…)`. 번호 · 주소가 맞는 `FLOAT32` · `Float32` · `RO` 줄은 주소 0 · `0x1000`(→ 4096) 그대로 float32 2칸 표준 포인트 · 읽기 묶음이 되고 규칙 검사 error 0(필수 4개 값 없음은 review), 형식 칸은 비었고 비고에만 `FLOAT32`인 줄은 미분류 · FORMAT review · 묶음 밖. 번호만(`3000`) · 주소만(`0x1000` · `0`)인 줄은 원문 · 사유와 함께 `unconfirmed`.
- `tests/property/test_validate_props.py`(Hypothesis): 어느 포인트든 주소를 밀면 `REGISTER_ADDRESS`, 칸 수를 바꾸면 `COUNT`, 두 포인트 주소를 같게 하면 `OVERLAP`.
- `tests/unit/test_standardize.py`: GIMAC 40줄 fixture의 근거 원문을 표 줄로 되돌려(`gimac_rows`) 가짜 Bedrock(정답이 보기 안이면 고르는 답)으로 표준화하면 fixture의 Point 40개와 칸까지 같음. 후보 좁히기 예(상 · 선간 · 방향 · 모르는 단위 · 쓰기 전용), 보기 밖 답의 재질문과 실패 처리, 같은 이름 중복 · EX 전용 · 두 번 읽기 불일치의 확인 필요를 본다. 한 줄에 답이 둘이면 재질문하고, 또 그러면 미분류 · 확인 필요.
- `tests/unit/test_store_job_points.py`(moto): 처음은 PutItem(`reviewStatus=pending`), 다시 쓰면 AI 칸만 바뀌고 backend가 쓴 검토 칸이 그대로인지 본다.
- `tests/unit/test_store_jobs.py`(moto): 전이표 안 · 밖, 이전 상태 조건 실패, backend 칸 · 없는 작업 거절, failed 뒤 단계 기록 거절, traces 추가만, 진행률은 작은 done을 늦게 써도(쓰기 순서를 섞어 8번) 가장 큰 값이 남음, 토큰을 8번 더하면 합계가 맞고(failed 뒤 토큰은 거절), 기록 줄은 다른 호출과 같은 마지막 줄을 읽어 seq가 겹치면 다음 번호로 다시 써서 빠지거나 덮이지 않음 — 동시성은 DynamoDB 조건식의 원자성에 맡기고, moto는 조건 확인과 쓰기가 원자적이지 않아 스레드 대신 쓰기 순서 · 충돌을 재현, `update_json`은 다른 호출이 먼저 쓰면 다시 읽어 둘 다 남김.
- `tests/contract/test_job_points.py`: 표준화 결과 40개가 `messages.schema.json`의 Point(ProfileDoc.points 항목)를 통과하고, 테이블 키가 `dynamodb-tables.json`과 같고, AI 칸에 backend 칸이 없음.
- `tests/unit/test_generate.py`: GIMAC 40줄의 읽기 묶음(지원 조건 EX · 끊긴 곳에서 나눔, 같은 주소의 다른 fc는 따로, `max_read` 80 · 10 허용 · 0 · 125 거절), 쓰기 명령(Wh RESET, `access=write` · fc 5)은 `points`에 남고 읽기 묶음에는 없음, fixture 포인트 + 쓰기 명령으로 만든 초안이 fixture와 `readBlocks` · 쓰기 포인트만 다르고 규칙 검사를 통과, 필수 값이 빠지면 `REQUIRED`, RTU 기본값 채우기.
- `tests/property/test_read_blocks_props.py`(Hypothesis): 무작위 포인트(fc · 주소 · 칸 수 · 지원 조건 · 쓰기)에서 읽을 포인트가 모두 정확히 한 묶음 안에 있고, 묶음은 `max_read`칸 이하이며 fc · 지원 조건이 섞이지 않음.
- 실제 Bedrock 표준화(`tests/eval/test_standardize_eval.py`, `pytest -m eval`): fixture 40줄을 표 줄로 되돌려 Sonnet으로 표준화하고 번호별 `pointId` 일치 38/40(95%) 이상을 확인한다(`kind` · `confidence` 일치 수도 출력). `AUTOBRIDGE_GIMAC_PDF`가 있으면 PDF 읽기(Haiku) → 표준화 전체를 돌려 fixture 40줄 일치 36/40 이상, 표준 이름을 받은 줄이 fixture 번호 안(고조파 · 디멘드 · MAX는 미분류), 초안 규칙 검사 error가 0건인지 본다(읽지 않는 설정 · 정보 칸은 review).
- `tests/contract/test_profile_doc.py`: fixture가 `messages.schema.json`의 ProfileDoc(JSON Schema 2020-12)과 생성 모델을 통과.
- 단위 시험(AWS 없음): `tests/unit/conftest.py`가 선으로 그린 표가 있는 작은 PDF를 시험 때 만든다. S3는 moto.
- 실제 매뉴얼: GIMAC1000 PDF는 저장소에 넣지 않는다. `AUTOBRIDGE_GIMAC_PDF=<경로> uv run pytest tests/unit -k gimac`이면 코드 추출 332줄 · 표가 있는 쪽 1~6 · "EX Model" 비고 243줄을 확인하고(문서 살피기는 text_pdf · 21쪽 · 쪽 묶음 [1, 2, 3, 4] · [4, 5, 6]), 변수가 없으면 건너뛴다. BACnet 목록은 `tests/fixtures/bacnet_objects.csv`.
- AI 읽기: `tests/unit/test_parse_pdf_ai.py`가 가짜 Bedrock(`FakeBedrock`)으로 요청 모양 · 쪽 번호 되돌리기 · 출력 잘림 나누기 · 틀 검사 재질문을 본다.
- 대조: `tests/unit/test_parse_pdf_compare.py`가 칸 불일치(코드가 버리는 초기값 열을 AI가 note에 섞은 경우 포함) · 놓친 줄 · AI에만 있는 줄 · 실패한 쪽 · 겹친 쪽 중복 제거(앞 묶음 실패 시 뒤 묶음 사용 · 앞 묶음이 놓친 줄 보존 · name만 다를 때 줄 수 그대로 + `reread:name`) · 열 경계 오류 쪽 1번 다시 읽기 · 같은 번호 여러 줄의 일대일 짝짓기 · 번호가 빈 AI 줄 · 혼합 양식 PDF(아는 머리글이 없는 쪽의 AI 줄은 `code_missing`) · 빈 쪽 묶음 오류를 본다. GIMAC이 있으면 가짜 AI가 1칸을 틀리고 1줄을 놓칠 때 332줄 중 그 2줄만 표시되는지 본다.
- 실제 Bedrock: `AUTOBRIDGE_GIMAC_PDF=<경로> uv run pytest tests/eval -m eval -s` — 코드 332줄 · 실패 쪽 없음 · 놓친 줄 10줄 이하 · 확인 필요 33줄(10%) 이하를 확인한다.
- Excel: `tests/unit/test_parse_excel.py`가 제목 줄 · 세 칸짜리 문서 정보 줄 · 빈 줄 · 소제목 줄이 섞인 합성 영어 목록으로 머리글 찾기 · 셀 옮기기 · 열 의미 틀 검사 · 재질문을 본다. 실제 Bedrock으로는 `tests/eval/test_parse_excel_eval.py`가 같은 모양의 목록에서 열 의미(Size → byte 아님 포함)를 확인한다. 실제 Schneider Excel은 아직 없다.

- 파이프라인(`tests/unit/pipeline/`, moto DynamoDB · S3 + 가짜 Bedrock · 가짜 수리 Agent): 핵심 값 4개 + Giga 카운터 Excel 매뉴얼로 queued 작업 · 올린 원본 → review, 24항목 통과 · 초안 · job_points. 고장(word_swap) → 수리 1번 → review · repair.history(Lambda는 traces를 쓰지 않음), 단계 요청을 RepairRequest로 검사, 수리가 못 고치면 3번 뒤 needs_human, 고장 시험(entry=twin_test) → done(원래 초안은 그대로), 원본이 없으면 failed, 수리 중 오류면 needs_human + error, 수리 뒤 Validate가 review로 올린 포인트는 최종 초안과 job_points에서 같은 값, fault가 글자 · type 없는 객체면 거절(작업은 queued 그대로), dryRun은 Bedrock · Textract · AgentCore 클라이언트를 만들지 않고 작업 · job_points · traces · 버킷이 그대로. ParsePages: 5쪽 PDF(묶음 2개)에서 다른 호출이 읽는 중인 묶음은 건너뛰고, 오래된 표시 · 실패한 호출의 표시는 다시 가져가며, 읽기는 묶음마다 1번 · 대조는 모두 모인 뒤 1번이고, 작업 tokens는 실제 호출 수만큼(가짜 Bedrock 호출당 100 · 50) · job_logs는 묶음 · 실패 · 대조마다 한 줄. 표준 매핑 호출도 작업 tokens · costUsd에 더하고(작업 기록 step=standardize) 작업 토큰 상한을 넘으면 부르지 않는다(`test_metering.py`). 먼저 읽고 늦게 쓴 호출이 진행률을 되돌리지 못하고, 대조 실행권을 다른 호출이 가진 동안은 대조하지 않고, 가진 호출이 실패하면 풀려 재시도가 한 번만 대조. 계약 시험(`-m contract`)으로 수리 1번이 든 실제 실행에서 단계마다 받은 입력이 PipelineInput · StepOutput 칸만이고 출력이 StepOutput 칸 그대로인지, 실패 경로에서 Fail이 `{message: 계약 칸만, error: {Error, Cause}}`를 받고 오류를 작업에 저장하는지 본다. 합성 PDF는 쪽 파일 · 대조 · job_points를 거쳐 review까지 간다(속성 열 머리글이 R/W여도 형식 칸으로 자료형을 확인).
- `tests/contract/test_pipeline_messages.py`: 계약 예시 PipelineInput(+ dryRun)으로 단계 9개를 부른 출력이 StepOutput 스키마를 통과, I7 예시를 로컬 실행기가 받음, jobs · traces 키가 계약과 같음.
- 실제 Bedrock(`tests/eval/test_pipeline_eval.py`): 한글 머리글 Excel 매뉴얼로 읽기(Haiku) · 표준화(Sonnet)를 실제로 불러 queued 작업 → review(24항목 통과)를 확인한다(DynamoDB · S3는 moto).

- 일반 규칙(매뉴얼 없이 작은 합성 표): `test_notation.py`(자료형 · 속성 · 배율 · 단위 · 워드 순서 · 주소 표기), `test_table_cells.py`(머리글 의미 · 가로 · 세로 병합 · Excel 병합 칸 · 주소 체계 다수결 · 한 열 표 · Offset 기준 번호), `test_standardize_generic.py`(상 표기 · 흩어진 단위 · 배율 식 · 표 제목 파생 값 · 예약 · 요약 줄 · 확신 조건 · EM24 꼴 초안의 규칙 검사 error 0 · Offset · Hex/Dec 표), `test_manual_gold.py`(여러 매뉴얼 정답표 형식 · 채점 · `--gold-dir`). `test_reading_rules.py`(공백이 사라진 글 판정 · 여러 줄 머리글 · 좌우 표 · 소제목 · 제목 줄 · `Address | Register` 머리글 · AI 칸 배치 맞춤 · 상 표기 · 전력량 방향 · 일부 값 말 · 단위 없는 줄 · 배율 식 · 번호 문장과 0번 단서 · 같은 이름을 고른 여러 줄 · 자료형 아는 줄의 칸 차지 · 모델 전용 칸의 현장 확인 항목).
- 실제 매뉴얼 묶음: `uv run python -m autobridge_ai.evaluation.manuals [--id <id,…>] [--manifest <목록>] [--gold-dir <정답표 폴더>] [--cache <폴더>]`가 (id가 없으면 목록 전부, 목록의 상대 경로는 목록 파일 기준) 서버 없이 core 함수로 끝까지 돌려 상태 · 포인트 · 확인 필요 · 시간 · 토큰과 정답표(`tests/eval/gold/<id>.csv`) 정확도 · 확신 오답을 표로, 마지막 줄에 채점 문서 전체의 칸 정확도 · 확신 오답 합계를 낸다. `tests/eval/test_manuals_eval.py`(`-m eval`)는 맞추는 묶음 4개의 정확도 ≥ 0.9 · 확신 오답 0과 표 없는 문서의 안내를 확인하고, 매뉴얼 목록(`AUTOBRIDGE_SAMPLE_MANUALS`)이 없으면 건너뛴다.
- 정답표 · 지표는 [evaluation.md](evaluation.md).

## 10. 알려진 한계

- 다른 제조사 매뉴얼: Offset 표는 첫 모듈(문서의 첫 기준 번호) 기준으로만 절대 번호를 만든다 — 모듈 ID가 다른 장비는 현장에서 바꿔야 한다. 배율 식의 PT · CT 비율은 1:1로 둔다(확인 필요). 일반 가상 미터(twin-test.md)는 프로파일 자체 일관성만 시험하고 매뉴얼과의 일치는 확인하지 못한다. 주소 체계를 문서 문장 없이 가정으로 정한 문서(읽기 명령 3 · 4가 함께 나오는 PAC3200, 읽기 명령 문장이 없는 ABB · PM8000 xlsx)는 모든 포인트가 확인 필요라 검토 일이 많다. 같은 값을 여러 시트 · 표에 다시 적는 문서(Acuvim)는 고른 줄이 맞아도 확인 필요로 남는다. BACnet 객체 목록만 있는 문서는 계약 Point가 Modbus 출처만 받아 프로파일로 만들지 않는다.

- 계약 ProfileDoc이 계약 예시 모양 그대로라 좁다: `transform.inputs.giga`가 모든 포인트에 필수, `unit` · `bacnet` · `range` · `source.register` · `evidence.row`가 null 불가, `source.wordOrder`가 null 불가(1칸 포인트도 `ABCD`). 열거값(kind · confidence · access · wordOrder · objectType · type)은 스키마가 막지 않아 `FORMAT` 검사가 막는다.
- F038은 매뉴얼에 부호 설명이 없지만 1칸 16bit 정수로 보고 int16만 받는다. Giga 카운터 입력(`transform.inputs.giga.type`)은 계약 예시대로 uint16이다. F217~F225도 매뉴얼에 "F038형식"이라 int16으로 본다(비트 · 바이트 설정값의 부호는 쓰지 않음). F001(쓰기 명령 형식)은 쓰기 포인트라 형식 검사를 하지 않아 표에 넣지 않았다.
- `MAX_READ`(124)는 GIMAC1000 값이다. 다른 장비는 `validate_profile(..., max_read=)`로 바꾼다.
- 읽기 묶음 검사는 fc를 따지지 않고 주소만 본다(묶음에 fc 칸이 계약에 없음).
- 표준화 후보 좁히기의 이름 규칙은 사전 한글 이름과 단위 없는 줄의 양 낱말(`names`)뿐이다. 영어 이름 줄은 단위 · 상 · 방향으로 좁히고, 후보가 여럿이면 확인 필요가 된다. `delivered` · `received`만 적은 전력량은 문서마다 방향이 반대라 늘 확인 필요이다.
- 띄어쓰기를 되살리는 판정(영문 낱말 평균 길이 > 8)은 문서 단위이다. 한 문서 안에서 일부 쪽만 공백이 사라지면 놓친다. PDF 표의 `Size` 열은 레지스터 수로 읽고, 바이트 수였다면(자료형 칸 수의 2배) 확인 필요로 둔다.
- 읽기 모델(Haiku)은 생각을 끄고, 표준화 모델(Sonnet 5.5)은 생각을 끌 수 없어(`disabled`는 거절) 기본 그대로 둔다. 두 모델 모두 temperature를 받지 않아, 결과 흔들림은 후보 좁히기 · 같은 이름 규칙(`_winners`) 같은 코드 결정으로 줄인다.
- 번호 · 주소 한 열 표의 읽기 명령 · 1부터 센 번호는 문서 문장으로 정하고, 없으면 가정(확인 필요)한다. 장비별 규칙을 사람이 미리 주는 방법은 없다.
- 지원 조건은 비고의 "EX Model" 글자(`EX_NOTE`)로만 정한다. 다른 표기의 모델 조건은 `requires`가 null로 남는다.
- 읽기 묶음은 끊긴 칸을 건너뛰지 않아 GIMAC 40줄에 5묶음이다. 빈 칸을 함께 읽어 횟수를 줄일지는 장비가 없는 번호를 읽을 때 어떻게 답하는지 현장 확인 뒤 정한다.
- Converse 문서 입력은 citations를 켜야 쪽을 이미지로도 보는데, citations는 구조화 출력과 함께 쓸 수 없다. 지금은 citations 없이(글자 추출 모드) 읽으므로 AI 읽기와 코드 추출이 같은 PDF 글자층을 보게 되어 두 읽기가 완전히 독립적이지 않는다. 쪽 이미지(`image` 블록)를 함께 보내는 방식은 아직 정하지 않았다.
- 공통 앞부분(표 머리글 · 형식 암호표 · 각주 요약)과 프롬프트 캐시는 아직 붙이지 않았다 ([architecture.md 8절](../architecture.md#8-알려진-한계)).

- 계약 메시지에 맞춘 것: `fault`는 FaultRequest 객체 또는 null만 받는다. StepOutput에 `pageGroups` 칸이 없어 단계는 이 칸을 내지 않고, 묶음은 extract.json으로만 나눈다(6-10). Fail의 Catch 오류는 메시지에 넣지 않고 `{message, error}`로 나눠 받는다(6-10). `passed`가 null 불가라 twintest 밖에서는 받은 값을 그대로 넘긴다. 고장 시험 작업이 시험할 프로파일을 어디서 받는지(작업의 draftKey를 누가 채우는지)도 계약에 없다.
- 작업에 제조사 · 모델 칸이 없어 초안의 `device`는 작업 `device`에 그 칸이 있을 때만 채우고, 없으면 빈 글자 · `elec_meter`이다(I4 확정 때 정함).
