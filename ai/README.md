# ai

AutoBridge의 AI · 현장 쪽 Python 패키지(`autobridge_ai`)다. 전력미터 매뉴얼(PDF · Excel)을 읽어 연동 프로파일을 만들고, 가상 미터로 시험 · 수리한 뒤, 게이트웨이가 그 프로파일로 미터를 읽는다. 운영 중 경보는 운영 Agent가 진단한다.

구성 요소 · 내부 API · 메시지 · 설정 · 의존 관계는 저장소 최상위 [`docs/ai/`](../docs/ai/README.md)에 있다.

## 준비물

- Python 3.13 (`.python-version`)
- [uv](https://docs.astral.sh/uv/)
- Docker (이미지 빌드 · 로컬 Code Interpreter에만)
- Bedrock을 실제로 부를 때만 AWS 자격 증명

## 실행

```bash
cd ai
uv sync                      # 실행 + 개발 의존성
cp .env.example .env         # 로컬 값 (AUTOBRIDGE_ENV=local)
uv run poe api               # ai-api http://localhost:8000 (--reload)
```

## 시험

```bash
uv run ruff check . && uv run ruff format --check .
uv run pytest -m "not contract and not eval" --cov=autobridge_ai   # AWS 없이 (moto · 가짜 Bedrock)
uv run pytest -m contract                                          # 계약 시험 (../docs/contracts)
uv run pytest -m eval                                              # 실제 Bedrock (자격 증명 필요)
```

CI와 같은 검사 묶음은 저장소 최상위에서 `scripts/check.sh ai`.
