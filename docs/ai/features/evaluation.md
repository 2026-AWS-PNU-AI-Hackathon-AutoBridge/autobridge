# 정답표 · 채점 · 정확도 회귀

- 관련 문서: 측정(D1) [twin-test.md 6-5](twin-test.md#6-5-측정-evaluationmeasurepy) · 실제 매뉴얼 결과 [evaluation-results.md](../evaluation-results.md)
- 한 줄 요약: 정답표로 읽기 · 표준화 결과를 채점한다. CI 정확도 회귀와 측정(`poe measure`)이 같은 채점을 쓴다.
- 기준값: `evaluation/score.py`(`FIELDS` · `TYPE_ALIASES` · `BOOTSTRAP_ROUNDS`) · `evaluation/gold.py`(`GOLD_COLUMNS` · `SPLITS`) · `evaluation/__main__.py`(poe eval 옵션 기본값) · `data/baseline.json` · 저장소 최상위 `.github/workflows/ai.yml`의 `eval` job

## 0. 한눈에 보기

| 무엇 | 어디 |
|---|---|
| 정답표 | `data/gold.csv`(split = dev · sealed). 이 파일이 없으면 fixture `tests/fixtures/gold_gimac1000.csv`(GIMAC1000 40줄, dev 20 · sealed 20)로 채점한다(10절). 실제 매뉴얼 측정의 정답표는 `tests/eval/gold/` |
| 채점 (순수 함수) | `autobridge_ai.evaluation.score` — 줄 맞추기 · 정규화 · 지표 · 부트스트랩 95% 구간 |
| 채점 입력 | `autobridge_ai.evaluation.gold` — 정답표 CSV · ProfileDoc 포인트 · 문서 줄 목록 → 채점 줄 |
| 기준선 비교 · 갱신 | `uv run poe eval …` (`python -m autobridge_ai.evaluation`) · `data/baseline.json` |
| CI 정확도 회귀 | `ai.yml`의 `eval` job — core · agents · 모델 설정 · 정답표 · 기준선이 바뀐 PR |
| 단가표 | `config/pricing.json` (측정 · 모델 비교의 비용 계산) |

## 1. 용어

"왜 이 모델 · 이 구조인가"를 같은 정답표와 같은 채점 규칙으로 숫자로 남기고, 읽기 · 표준화를 바꾼 PR이 정확도를 떨어뜨리지 않았는지 CI가 확인하려고 채점한다.

| 용어 | 뜻 |
|---|---|
| 정답표 줄 | 사람이 AI 결과를 보지 않고 쓴 레지스터 표 한 줄 |
| 7칸 | 채점하는 칸: `address` · `fc` · `count` · `type` · `scale` · `unit` · `pointId` |
| 짝 없는 정답 줄 | 같은 (문서, 근거 쪽, 원문 줄 번호)의 결과 줄이 없는 정답 줄 — 7칸 모두 틀림 |
| 없는 줄 생성 | 문서에 없는 (문서, 쪽, 줄)의 결과 줄 — 정확도와 따로 셈. 문서 줄 목록이 있어야 셀 수 있음 |
| 문서 줄 목록 | 코드가 원문에서 뽑은 표 줄의 (쪽, 줄 번호) 전부 — 정답표 밖이지만 문서에 있는 줄을 가려내는 데 씀 |
| 확신 오답 | 틀린 칸이 있는데 초록(`confidence=high`)인 결과 줄 |
| 노랑 | `confidence=review`("확인 필요") 결과 줄 |
| 기준선 | 지금 기본 브랜치의 지표 (`data/baseline.json`) |

## 2. 흐름

1. 정답표 읽기: `read_gold(path)` — 열을 확인하고 split(dev · sealed)으로 거른다. (docKey, page, line)이 겹치면 오류.
2. 결과 만들기: `--predictions <docKey>=<ProfileDoc JSON>`이면 그 파일을 쓴다. `--predictions` 없이 부르면 종료 코드 2로 끝난다(10절).
3. 결과 줄로 바꾸기: `rows_from_profile` — ProfileDoc 포인트의 `source.address · fc · count · type`, `unit`, `pointId`, `transform.expr`에서 구한 배율. 열쇠는 `(docKey, evidence.page, evidence.row)`.
4. 채점: `score(gold, predicted, skip, doc_lines)` → 지표 (6절). `skip`은 다른 split의 정답 줄, `doc_lines`는 `--doc-lines`로 받은 문서 줄 목록(채점 문서 전부에 있을 때만).
5. 비교 또는 갱신: `--write-baseline`이면 기준선을 쓰고 끝. 아니면 기준선과 비교 → 회귀면 `--retry`번 처음부터 다시 채점.

커밋된 기준선은 fixture dry-run 기준선이다(6절 CI dry-run). **정답표(`data/gold.csv`)를 넣는 PR에서 `uv run poe eval --gold data/gold.csv --split dev --write-baseline`으로 기준선을 다시 쓴다.** 기준선에 적힌 정답표 해시 · split과 다르면 비교하지 않고 종료 코드 2로 다시 쓰라고 알린다.

## 3. 데이터 모양

- 정답표 CSV 열: `register,address,fc,count,type,scale,unit,pointId,labelKo,docKey,page,line,split`. `line`은 결과의 `evidence.row`와 같은 원문 줄 번호. `register` · `labelKo`는 사람이 보는 칸이라 채점하지 않는다.
- 문서 줄 목록 JSON: `[[쪽, 줄 번호], …]` (`gold.read_doc_lines`). 문서마다 하나, `--doc-lines <docKey>=<경로>`.
- 결과: 계약 ProfileDoc(camelCase dict)의 `points`. `evidence.row`가 없는 포인트는 짝지을 수 없어 뺀다. 표 줄 목록(표준화 전)도 `Row(key, values, confidence)`로 만들면 같은 `score()`로 채점한다.
- 지표 (`Score.metrics()`, poe eval이 JSON 한 줄로 출력):

| 칸 | 뜻 |
|---|---|
| `rows` | 채점한 정답 줄 수 |
| `fieldAccuracy` · `fieldAccuracyCi95` | 칸 정확도 = 맞은 칸 / (정답 줄 × 7), 95% 구간 |
| `rowExactRate` · `rowExactCi95` | 줄 완전 일치율 = 7칸 모두 맞은 줄 / 정답 줄, 95% 구간 |
| `confidentWrong` | 확신 오답 (건) |
| `yellowRate` · `yellowHitRate` | 노랑 비율 = 노랑 / 짝지은 결과 줄, 노랑 적중률 = 노랑 가운데 실제로 틀린 줄 / 노랑 |
| `missingRows` | 짝 없는 정답 줄 |
| `fabricatedRows` | 없는 줄 생성. 문서 줄 목록이 없으면 `null`(셀 수 없음 — 0이 아님) |
| `duplicateRows` | 같은 (문서, 쪽, 줄)의 두 번째 결과 줄 (첫 줄만 채점) |
| `perField` | 칸별 정확도 (D1 색 지도용) |

- 기준선 `data/baseline.json`: `gold`(경로) · `goldSha256` · `split` · `models`(reading · interpret의 model_id) · `metrics`.

## 4. 모듈 · 주요 파일 · 실행 환경

| 파일 | 하는 일 |
|---|---|
| `evaluation/score.py` | 줄 맞추기 · 정규화 · 지표 · 부트스트랩 (순수 함수) |
| `evaluation/gold.py` | 정답표 CSV 읽기 · ProfileDoc 포인트 → 결과 줄 · 문서 줄 목록 읽기 |
| `evaluation/baseline.py` | 기준선 만들기 · 쓰기 · 읽기 · 비교 |
| `evaluation/__main__.py` | poe eval 명령 |
| `evaluation/dry_run.py` | CI dry-run — fixture에 읽기 오류를 넣고 core 규칙 검사로 노랑을 켠 결과 (`--dry-run`) |

- poe eval 옵션: `--gold`(기본 `data/gold.csv`) · `--split dev|sealed`(기본 dev) · `--baseline`(기본 `data/baseline.json`) · `--max-drop`(%p, 기본 2) · `--max-confident-wrong-increase`(기본 0) · `--retry`(기본 0) · `--write-baseline` · `--predictions DOCKEY=PATH`(여러 번) · `--doc-lines DOCKEY=PATH`(여러 번) · `--dry-run`.
- 종료 코드: 0 통과 · 1 정확도 회귀 · 2 입력 · 설정 오류(정답표 없음, 기준선과 정답표가 다름, 파이프라인 없음).
- `data/`는 배포 코드가 아니어서 이미지(`.dockerignore`, Dockerfile은 `src/` · `config/`만 복사)와 커버리지(`source = autobridge_ai`)에 들어가지 않는다.

## 5. 계약

해당 없음 — 내부 API · 메시지 · 테이블을 쓰지 않는다. 결과 입력 모양만 계약 ProfileDoc 포인트를 따른다.

- 요약을 `autobridge_tests`에 넣어 시험 요약(D1)으로 내보내는 측정(`poe measure`)은 이 채점을 그대로 부른다 → [twin-test.md](twin-test.md) 3-3 · 6-5절.

## 6. 처리 규칙

모두 코드가 한다. AI는 채점에 관여하지 않는다.

- **줄 맞추기**: (docKey, 근거 쪽, 원문 줄 번호)로 짝짓는다. 짝 없는 정답 줄은 7칸 모두 틀림. 짝 없는 결과 줄은 문서 줄 목록에 있으면 정답표 밖의 정상 줄이라 넘기고, 없으면 없는 줄 생성이다. 문서 줄 목록이 없으면 생성 수는 `null`이다. 다른 split의 정답 줄(`skip`)과 같은 열쇠의 결과 줄은 채점에도 생성에도 넣지 않는다(봉인 줄 보호).
- **정규화** (정규화 표는 gold-1.0과 함께 고정, `TYPE_ALIASES`):
  - 자료형: 소문자 · 공백 · `_` · `-` 없앤 뒤 사전 표기로 (`INT16U`→`uint16`, `Float 32`→`float32`, `F004`→`float32` …)
  - 단위: 대소문자 · 공백 무시
  - 배율: 수치로 비교 (`1e-3` = `0.001`). 결과의 배율 = 계산식 f(raw=1) − f(raw=0), 다른 입력(giga 등)은 0
  - address · fc · count: 정수. `0x`로 시작하면 16진수, 나머지는 10진수 (`04` = 4, `0x10` = 16). pointId: 글자 그대로
  - 빈 값 · 읽을 수 없는 값은 틀림
- **확신 오답 · 노랑**: 짝지은 줄만 센다. 짝 없는 정답 줄은 확신 오답이 아니라 `missingRows`로 센다.
- **부트스트랩**: 칸들은 줄 단위로 함께 틀리므로 정답 줄 단위로 1,000번 다시 뽑아 평균의 2.5% · 97.5% 값을 적는다. 씨앗 0으로 고정해 같은 입력이면 같은 구간이다. 2%p 미만 차이는 "차이 없음".
- **정확도 회귀 판정**: 칸 정확도가 `--max-drop`%p 넘게 떨어지거나 확신 오답이 `--max-confident-wrong-increase`건 넘게 늘면 회귀. 하락폭은 십진수로 계산해 허용폭과 정확히 같은 하락(예: 1.0 → 0.98, 2%p)은 통과이다.
- **CI `eval` job**: `ai/` 기준 경로 `src/autobridge_ai/(core|agents)/` · `config/models.yaml` · `data/gold.csv` · `data/baseline.json`이 바뀐 PR만 돈다. `data/gold.csv`가 있으면 Bedrock으로 dev 줄, 없으면 AWS 없이 dry-run으로 채점해 기준선과 비교한다 (`--max-drop 2 --max-confident-wrong-increase 0 --retry 1`). 봉인 줄은 CI에서 쓰지 않는다.
- **CI dry-run** (`--dry-run`): GIMAC 40줄 fixture의 dev 줄에 읽기 오류 4건(`READING_ERRORS` — 칸 수 · 번호 밀림 · 단위 변환 빠짐 · 단위)을 넣고, 지금 `core/validate.py`의 `validate_profile`이 잡은 포인트를 노랑으로 바꿔 채점한다 (근거 쪽 글자는 fixture 근거 원문으로 만듦). 기준선은 4건 모두 노랑 = 확신 오답 0이고, core 규칙 검사가 한 건이라도 놓치게 바뀌면 확신 오답이 늘어 job이 실패한다. 읽기 · 표준화 자체의 회귀는 dry-run이 재지 않는다(10절).

## 7. 실패 · 재시도 · 비용

- 회귀면 `--retry`번 처음부터(결과 만들기부터) 다시 채점하고, 한 번이라도 통과하면 통과이다. CI는 1번.
- 정답표가 바뀌면 기준선과 비교하지 않고 종료 코드 2 → 같은 PR에서 `--write-baseline`.
- 비용: dry-run · fixture 채점은 0. Bedrock 채점 비용은 AI 호출 기록의 비용 식([architecture.md 5절](../architecture.md#5-로그--ai-호출-기록--비용))으로 계산하고, 측정은 `config/pricing.json` 단가표로 고정한다.

## 8. 시간 · 비용 한도

- 봉인(sealed) 줄은 정답표 판(gold-1.0)을 고정한 뒤에만 채점하고, 채점 횟수를 최소로 둔다. 봉인 줄 결과를 보고 규칙을 고치지 않는다.
- dry-run은 AWS를 부르지 않는다.

## 9. 시험

- `tests/unit/test_evaluation_score.py`: 짝 없는 정답 줄은 7칸 모두 틀림, 없는 줄 생성은 따로 셈(문서 줄 목록이 없으면 `null`), 같은 줄 두 번째, 봉인 줄 보호, 확신 오답 · 노랑 적중률 · 칸별 정확도 · 95% 구간, 정규화 표(`04` = 4 포함).
- `tests/unit/test_evaluation_gold.py`: fixture 정답표 dev 20줄 × GIMAC 40줄 ProfileDoc 채점, 계산식 배율, 근거 줄 번호 없는 포인트, 문서 줄 목록 읽기, 정답표 열 · split 검사.
- `tests/unit/test_evaluation_cli.py`: 회귀면 재채점 뒤 실패하는지, `--doc-lines`가 있을 때만 없는 줄 생성을 세는지, 기준선 쓰기 · 정답표 바뀜 · 입력 오류.
- `tests/unit/test_evaluation_ci.py`: 워크플로의 변경 경로 규칙이 core · agents · 모델 설정 · 정답표 · 기준선에 걸리는지, 워크플로의 dry-run 명령이 커밋된 기준선과 비교해 통과하는지, core 규칙 검사를 일부러 약하게 바꾸면(COUNT를 놓침 · 아무것도 못 잡음) 같은 명령이 재채점 뒤에도 실패하는지, `data/`가 이미지에 안 들어가는지.
- 목표: 확신 오답 0건 · 노랑 25% 이하 · 표준화 정확도 90% 이상. 확신 오답은 항상 노랑 비율과 한 쌍으로 적는다.
- 모델 · 구조 비교의 판정 규칙(비교 전에 정함): 칸 정확도 차이 2%p 미만이면 싸고 빠른 쪽, 확신 오답이 1건이라도 늘면 채택 안 함, 노랑 비율이 5%p 넘게 늘면 줄어든 비용과 늘어난 검토 시간을 함께 적고 판단. 결정은 dev로, 확인은 봉인으로.

## 10. 알려진 한계

- 문서 줄 목록 파일을 만드는 경로가 없어 poe eval · CI의 `fabricatedRows`는 `null`이고, 회귀 판정에 쓰지 않는다. 코드 추출 줄을 `--doc-lines`로 내보내야 한다.
- dry-run은 core 규칙 검사만 잰다. poe eval은 결과를 스스로 만들지 않는다(`predict_with_pipeline` 미연결). `--predictions` 없이 부르면 종료 코드 2로 끝나고, 이 상태로 `data/gold.csv`를 넣으면 CI Bedrock 모드도 종료 코드 2로 실패한다.
- `data/gold.csv`(사람이 쓴 정답표 60줄)는 저장소에 없다. 그래서 CI 정확도 회귀는 fixture dry-run으로만 돈다.
- 실제 매뉴얼 측정(`evaluation.manuals`)은 CI 밖에서 사람이 돌린다. 결과는 [evaluation-results.md](../evaluation-results.md).
- Bedrock 모드 eval job의 소요 시간 · 비용은 재지 않았다.
