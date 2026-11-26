# 기여 안내

## 작업 흐름

1. 이슈를 만든다(양식: 작업 · 버그 · 요청 · 계약 변경). 라벨 `area:<부분>`은 양식 값과 제목으로 자동으로 붙는다. 다른 부분의 기능 · 수정이 필요하면 "다른 팀 요청" 양식으로 받는 팀에 맡긴다.
2. `develop`에서 브랜치를 딴다.
3. 커밋하고 `develop`으로 PR을 연다.
4. 필수 체크 `ci`가 통과하면 작성자가 **Squash**로 합친다. 리뷰 승인은 필수가 아니고, 리뷰 요청은 [CODEOWNERS](.github/CODEOWNERS)가 보낸다.
5. 배포: `develop → main` 릴리스 PR(제목 `release: <요약>`)을 merge commit으로 합치면 CI가 배포한다.

| 항목 | 규칙 |
|---|---|
| 이슈 제목 | PR 제목과 같은 `type(area): 설명`. 양식의 앞머리 `[FE-00]`은 프로젝트 보드에서 쓰는 작업 번호(부분 약자 `FE` · `BE` · `AI` · `INF` + 보드 순서)이고 선택이다. 번호가 없으면 지운다 |
| 브랜치 | `feature/<기능>` · `fix/<기능>` · `chore/` · `docs/` · `test/` · `refactor/` · `ci/` · `perf/` — 소문자 kebab-case. 기능 이름은 `docs/<부분>/features/` 문서 이름을 따른다 |
| PR 제목 | Conventional Commits, area는 `frontend` · `backend` · `ai` · `infra` 중 하나: `feat(frontend): 연동 요청 업로드` |
| PR 본문 | `Closes #번호`. 나눠 올리는 중간 PR은 `Refs #번호` |
| 크기 | 변경 400줄 이하(자동 생성 파일 제외 — 잠금 파일 · `docs/contracts/` · 생성 모델 · `schema.d.ts`) |
| 커밋 | 의미 단위. 형식은 PR 제목과 같다 |

CI가 PR 제목 · 브랜치 이름 · 이슈 연결 · 크기 · 비밀(gitleaks) · 의존성 취약점(trivy)을 검사한다. 바뀐 폴더의 검사만 돌고, `docs/contracts/`나 공용 워크플로가 바뀌면 네 부분을 모두 검사한다.

## 로컬 검사

```bash
scripts/check.sh            # 모두
scripts/check.sh backend    # 하나만: ai | backend | frontend | infra | repo
```

`scripts/check.sh`는 부분마다 CI 검사 job의 핵심 명령을 그대로 돌린다(ai는 ruff · pyright · 단위 · 통합 · 계약 시험, infra는 tsc · eslint · prettier · synth · jest). `repo`는 레포 공통 검사로, 셸 스크립트(shellcheck) · 최상위 Python 스크립트(`ruff.toml` — `scripts/` · `infra/scripts/`) · 워크플로(actionlint)를 본다. 도구 판은 `check.sh`에 고정돼 있고 CI의 `repo` job(pr-rules.yml)이 같은 명령을 돈다. 모르는 부분 이름을 주면 사용법을 보이고 끝낸다.

### pre-commit

커밋 전에 형식 · 비밀 검사를 돌리려면 [pre-commit](https://pre-commit.com/)을 한 번 설치한다. 훅 목록은 최상위 [`.pre-commit-config.yaml`](.pre-commit-config.yaml)에 있다.

```bash
uv tool install pre-commit        # 또는 pipx install pre-commit
pre-commit install                # 레포 최상위에서 — git commit마다 바뀐 파일만 검사
pre-commit run --all-files        # 처음 한 번 전체 검사
```

| 훅 id | 대상 | 부르는 도구 |
|---|---|---|
| `ruff-check` · `ruff-format` | `ai/` · `scripts/` · `infra/scripts/` | `uv run --project ai --frozen ruff` (ai/uv.lock의 판, 설정은 가장 가까운 `ai/pyproject.toml` · `ruff.toml`) |
| `prettier-frontend` · `eslint-frontend` | `frontend/` | `pnpm exec prettier --write` · `pnpm exec eslint` |
| `prettier-infra` · `eslint-infra` | `infra/` | `npx prettier --write` · `npx eslint` |
| `spotless-backend` | `backend/` Java · Gradle 파일 | `./gradlew spotlessApply` (한 번에 전부) |
| `gitleaks` | 전체 | gitleaks v8.21.2 (CI와 같은 판) |
| `shellcheck` | `*.sh` | shellcheck-py v0.11.0.1 (`scripts/check.sh repo`와 같은 판) |
| `trailing-whitespace` · `end-of-file-fixer` · `mixed-line-ending` · `check-added-large-files`(1MB) · `check-merge-conflict` · `check-yaml` · `check-json` · `check-toml` | 전체 | pre-commit 기본 훅 (Markdown 줄 끝 두 칸 줄바꿈은 남김) |

편집기 공통 규칙(UTF-8 · LF · 들여쓰기)은 최상위 `.editorconfig`, 줄 끝 · 바이너리 · 생성 파일 표시는 `.gitattributes`에 있다.

훅은 각 부분의 도구를 그대로 부르므로 먼저 의존성을 설치한다: `(cd ai && uv sync)` · `(cd frontend && pnpm install)` · `(cd infra && npm ci)` · Java 21(spotless). 급할 때 훅 하나만 건너뛰려면 `SKIP=<훅 id> git commit …`을 쓴다. CI는 같은 검사를 다시 돌린다.

## 계약 변경

[`docs/contracts/`](docs/contracts/README.md)는 frontend · backend · ai · infra가 함께 쓰는 API · 메시지 · 테이블의 단일 원본이다. 계약에 없는 칸 · 경로는 만들지 않는다. 계약 시험의 "규약 맞음"이 부분 사이 완료 기준이다.

바꾸는 절차와 버전 규칙은 [docs/contracts/README.md "바꾸는 법"](docs/contracts/README.md#바꾸는-법)에 있다.

## 인프라 변경

- AWS 자원은 모두 `infra/`의 CDK로 만든다. 콘솔에서 바꾼 것은 다음 배포에서 되돌아간다(운영 목록 SSM 값 · 비밀 값은 예외 — [docs/infra/operations.md](docs/infra/operations.md)).
- IAM · 보안 그룹이 바뀌는 PR은 본문에 이유를 적고 `security-change` 라벨을 붙인다. CI가 `cdk diff`로 확인한다.
- 새 환경 변수 · 비밀이 필요하면 같은 PR에서 `infra/`도 고친다.

## 배포 동결

레포 변수 `DEPLOY_FREEZE=true`이면 `main`에 합쳐도 자동 배포하지 않는다. 이때는 Actions › ci › Run workflow(브랜치 `main`, `component`, `ref`=main에 있는 커밋)로만 배포한다. 동결 중 합친 변경은 풀린 뒤에도 자동으로 배포되지 않으므로, 풀 때 바뀐 부분을 수동 실행으로 한 번 배포한다.

동결 중에 `main`으로 합쳐도 되는 예외는 세 가지다: 보안 수정, 운영 장애 복구, 직전 배포 되돌리기. 예외로 합칠 때는 PR 본문 "배포 영향"에 어느 예외인지 적고, 팀(CODEOWNERS의 해당 부분 담당)에 알린다.

## 문서

- 기술 문서는 모두 [`docs/`](docs/README.md)에 있다. 각 부분 폴더의 `README.md`는 실행 명령과 문서 링크만 둔다.
- 동작 · 설계가 바뀌면 같은 PR에서 `docs/<부분>/`의 해당 문서를 고친다.
- 같은 내용은 한 곳에만 쓰고 링크한다.
- 문서는 `~한다`체로 쓴다(화면 문구 인용은 그대로).

## 비밀 · 보안

키 · 비밀번호 · 계정 번호 · 개인 연락처를 코드 · 이슈 · PR에 올리지 않는다. 값은 Secrets Manager나 SSM에 두고, 배포는 GitHub OIDC 역할로 한다.

보안 취약점은 공개 이슈로 올리지 않는다. 신고 방법은 [SECURITY.md](SECURITY.md)에 있다.
