# 산출물 파일 형식

B4가 내려받기 주소를 주는 BMS 연동 파일 4종이다 — backend가 B3 승인 때 쓰는 CSV 2 · PDF 1과 ai가 I4에서 쓰는 `profile.json`. 모두 I4가 확정한 프로파일(ProfileDoc) 하나에서 나온다.

| `kind` (B4) | 파일 이름 (B4 `fileName`) | S3 키 | 만드는 쪽 |
|---|---|---|---|
| `profile_json` | `profile.json` | I4 응답의 `s3Key` (보통 `profiles/{profileId}/v{n}/profile.json`) | ai (I4) |
| `points_csv` | `points.csv` | `profiles/{profileId}/v{n}/artifacts/points.csv` | backend (B3) |
| `bacnet_csv` | `bacnet_objects.csv` | `profiles/{profileId}/v{n}/artifacts/bacnet_objects.csv` | backend (B3) |
| `integration_spec_pdf` | `연동설정서_{설비 이름}.pdf` | `profiles/{profileId}/v{n}/artifacts/integration_spec.pdf` | backend (B3) |

- 산출물은 처음 한 번만 쓴다(`If-None-Match: *`). 이미 있으면(412 · 409) 확정된 파일을 그대로 둔다. 같은 판을 다시 승인해도 파일이 바뀌지 않는다.
- B4 주소는 10분 유효한 S3 미리 서명 GET 주소이며 `Content-Disposition: attachment; filename*=UTF-8''<파일 이름>`을 붙인다.
- 코드: `backend/src/main/java/io/autobridge/api/artifact/` — `ArtifactStore`(쓰기 · 서명), `export/`(`PointsCsvWriter` · `BacnetCsvWriter` · `SpecPdfWriter` · `Csv`).

## profile.json

공개 계약이 아니라 메시지 계약 [`../contracts/messages.schema.json`](../contracts/messages.schema.json)의 `ProfileDoc` 모양 그대로다. 게이트웨이가 읽는 유일한 설정 파일이다. backend는 이 파일을 읽기만 한다.

## points.csv

| 항목 | 규칙 |
|---|---|
| 인코딩 | UTF-8, 맨 앞에 BOM(`EF BB BF`, Excel 호환) |
| 구분자 · 줄 끝 | 쉼표 · CRLF |
| 헤더 | 1줄 |
| 값 | ProfileDoc `points[]`를 한 줄씩. null은 빈 칸. 쉼표 · 따옴표 · 줄바꿈이 든 값은 큰따옴표로 감싼다. `=` · `+` · `-` · `@` · 탭으로 시작하는 글(숫자 제외)은 Excel 수식으로 실행되지 않게 앞에 `'`를 붙인다 |

| 열 | ProfileDoc 경로 |
|---|---|
| `pointId` | `pointId` |
| `labelKo` | `labelKo` |
| `unit` | `unit` |
| `fc` | `source.fc` |
| `register` | `source.register` |
| `address` | `source.address` |
| `count` | `source.count` |
| `type` | `source.type` |
| `wordOrder` | `source.wordOrder` |
| `expr` | `transform.expr` |
| `access` | `access` |
| `bacnetObjectType` | `bacnet.objectType` |
| `bacnetInstance` | `bacnet.instance` |
| `bacnetUnits` | `bacnet.units` |
| `confidence` | `confidence` |
| `evidencePage` | `evidence.page` |
| `evidenceRow` | `evidence.row` |

```text
pointId,labelKo,unit,fc,register,address,count,type,wordOrder,expr,access,bacnetObjectType,bacnetInstance,bacnetUnits,confidence,evidencePage,evidenceRow
energy_active_import,누적 전력량,kWh,4,30033,32,2,float32,ABCD,(raw + giga * 1e9) * 0.001,read,analog-input,4,kilowatt-hours,review,1,36
```

## bacnet_objects.csv

| 항목 | 규칙 |
|---|---|
| 인코딩 | UTF-8 (BOM 없음) |
| 구분자 · 줄 끝 | 쉼표 · CRLF, 헤더 1줄. 값 규칙은 points.csv와 같다 |
| 대상 | `bacnet`이 있는 포인트만 (없는 포인트는 뺀다) |

| 열 | 값 |
|---|---|
| `objectType` | `bacnet.objectType` |
| `instance` | `bacnet.instance` |
| `objectName` | `{설비 이름}.{pointId}` (설비 이름 = 작업 `device.name`) |
| `description` | `labelKo` |
| `units` | `bacnet.units` |
| `pointId` | `pointId` |
| `modbusRegister` | `source.register`, null이면 `source.address` |

```text
objectType,instance,objectName,description,units,pointId,modbusRegister
analog-input,4,PM-01.energy_active_import,누적 전력량,kilowatt-hours,energy_active_import,30033
```

## integration_spec.pdf

A4 크기, 한글 글꼴(Noto Sans KR Regular 부분 글꼴, `backend/src/main/resources/fonts/NotoSansKR`, SIL OFL 1.1)을 넣은 연동 설정서다. XHTML을 만들어 openhtmltopdf로 그린다.

| 절 | 내용 |
|---|---|
| 1 장치 정보 | 설비 이름 · 위치(site / floor) · 설비 ID · 제조사 · 모델 · 종류 · 문서 버전 · 프로파일 ID와 판 |
| 2 통신 설정 | `transport` · `host` · `port` · `slaveId` · `baud` · `parity` · `deviceInstance` · `pollMs` |
| 3 포인트 목록 | ProfileDoc 포인트 |
| 4 BACnet 객체 | `bacnet`이 있는 포인트의 객체 |
| 5 현장 확인 항목 | ProfileDoc `siteChecks` (글 목록) |
| 6 근거 쪽 목록 | 매뉴얼 쪽 → pointId |
| 7 승인 기록 | 승인자 · 시각(I4가 확정한 ProfileDoc의 `createdBy` · `createdAt`), 검토한 포인트(`reviewStatus`가 `pending`이 아닌 job_points 전체)의 결과 · 메모 |

- 2절의 통신 설정은 작업의 `connection`(A4에서 받은 현장 값), 없으면 ProfileDoc의 `connection`이다.
- 승인 기록은 요청한 사람이 아니라 I4 확정 기록이라, 동시 승인 · 재시도에서도 같은 내용이다.
- 글자는 XHTML 이스케이프하고 XML에 못 쓰는 제어 문자는 지운다.
- 부분 글꼴이라 한글 음절 · 라틴 · 기호 밖의 글자(한자 등)는 빈칸으로 나온다.
