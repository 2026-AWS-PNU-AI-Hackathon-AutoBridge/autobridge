# CI/CD

워크플로는 레포 최상위 `.github/workflows/`에 있다. 필수 체크는 `ci` 하나이고, `main`에서는 infra 배포가 끝난 뒤 앱이 배포된다.

## 워크플로

| 워크플로 | 언제 | 하는 일 |
|---|---|---|
| `ci.yml` | PR(`develop` · `main` 대상) · `develop` · `main` 푸시 · 수동 실행 | 바뀐 폴더를 고르고 부분별 워크플로를 부름. 집계 job `ci`가 필수 체크. `main`에서는 infra 배포 → `ai-deploy` · `backend-deploy` · `frontend-deploy` |
| `infra.yml` | `ci.yml`이 부름 | 계약 검사 · CDK 검사(tsc · lint(eslint · prettier) · synth · jest) / PR이면 `cdk diff` 댓글 · 보안 변경 확인 / `main`이면 배포 → 스모크 → 기록 · 롤백 |
| `ai.yml` · `backend.yml` · `frontend.yml` | `ci.yml`이 부름 | 검사 · 이미지 빌드 · 취약점 / `main`이면 이미지 push → SSM 태그 → 자기 스택 배포 → 스모크 → 롤백 |

ai.yml의 검사는 check(ruff · pyright · pip-audit · 단위 시험, 커버리지 문턱) · integration(실제 Modbus TCP 가상 미터 · 게이트웨이) · contract · eval job으로 나뉜다. ai · backend의 롤백 조건은 같다: 배포 실패, 스모크 job 실패, 스모크 결과 fail.
| `pr-rules.yml` | `ci.yml`이 PR에서 부름 | PR 제목 · 브랜치 이름 · 이슈 연결 · 변경 400줄 이하 · gitleaks · trivy, `repo` job이 `scripts/check.sh repo`(shellcheck · 최상위 Python 스크립트 ruff · actionlint) |
| `smoke.yml` | 배포 워크플로가 부름 | 배포 직후 스모크 ([`infra/e2e/smoke.sh`](../../infra/e2e/smoke.sh)) |
| `contract-release.yml` | 태그 `contract-v*` 푸시 | 태그 = `info.version` 확인 · 계약 검사 → GitHub 릴리스(계약 파일 첨부) |
| `issue-labels.yml` | 이슈 열기 · 고치기 | 이슈 양식 값 → 라벨 · 담당자 |

서드파티 액션은 커밋 SHA로 고정하고(주석에 버전), Dependabot이 함께 올린다. 워크플로가 직접 받는 도구(oasdiff 이미지 태그 · gitleaks 바이너리 버전과 체크섬)는 Dependabot이 올리지 않으므로 사람이 올린다.

## 바뀐 폴더 판정

`ci.yml`의 `changes` job이 바뀐 파일로 돌릴 부분(ai · backend · frontend · infra)을 고른다.

| 바뀐 파일 | 돌릴 부분 |
|---|---|
| `docs/contracts/*` | 네 부분 모두 |
| `.github/workflows/ai.yml` · `backend.yml` · `frontend.yml` · `infra.yml` | 그 부분 |
| `.github/workflows/issue-labels.yml` · `contract-release.yml` | 없음 |
| 그 밖의 `.github/workflows/*` (`ci.yml` · `pr-rules.yml` · `smoke.yml`) | 네 부분 모두 |
| `ai/*` · `backend/*` · `frontend/*` · `infra/*` | 그 폴더의 부분 |
| 그 밖(`docs/`의 다른 문서 · 최상위 파일 · `scripts/` 등) | 없음 (PR이면 `pr-rules`만) |

비교 기준:

| 이벤트 | 기준 |
|---|---|
| PR | base 커밋 (`base...HEAD`) |
| `main` 푸시 | **마지막으로 성공한 `main` 푸시 실행**의 커밋 |
| `develop` 푸시 | 푸시 전 커밋 (`before`) |
| 수동 실행 | 고른 `component` 하나 |

기준 커밋이 없으면(첫 실행 · 새 브랜치 · 강제 푸시) 네 부분 모두 돈다. `main` 실행은 동시 실행 그룹 `deploy-main` 하나로 줄을 서므로 뒤 실행이 대기 중인 실행을 밀어낼 수 있는데, 밀려난 실행과 실패한 배포의 변경은 다음 실행이 함께 배포한다.

## 배포 순서

```text
main 푸시 ─→ changes ─→ 검사(infra · ai · backend · frontend) ─→ ci
                         └ infra: 배포 → 스모크 → 기록 / 롤백
                                   └─(infra가 실패 · 취소가 아니면)→ ai-deploy · backend-deploy · frontend-deploy
```

앱 배포 job은 자기 부분이 바뀌었고, 자기 검사가 통과했고(수동 실행이면 검사를 건너뜀), infra job이 실패 · 취소가 아닐 때만 돈다.

| 부분 | 배포 | 스택 |
|---|---|---|
| infra | `cdk synth`(SSM 이미지 태그를 컨텍스트로) → 배포 대상 고르기 → `cdk deploy --exclusively` (동시 3) | 아래 "배포 대상" |
| ai | 이미지 5개 빌드 · ECR push(이미 있는 태그면 건너뜀) → SSM 태그 5개 → `cdk deploy --exclusively` | `AutoBridge-AiServices` · `AutoBridge-Pipeline` · `AutoBridge-Agent` |
| backend | `bootJar` · 이미지 빌드 · ECR push → SSM 태그 → `cdk deploy --exclusively` | `AutoBridge-Backend` |
| frontend | `pnpm build` → 해시 파일 업로드(지난 파일 유지) → `releases/<SHA>/index.html` 보관 → `index.html` 전환 · CloudFront 무효화 | (S3 · CloudFront만) |

- 앱 CI의 `cdk deploy`는 같은 레포의 `infra/`(그 실행의 커밋)를 쓰고, 자기 스택이 아직 없으면 이미지 · 태그만 올리고 건너뛴다.
- ECS 서비스는 배포 회로 차단기(rollback), 스택은 CloudFormation 롤백이 먼저 막아 준다.

### 배포 대상

infra 배포는 [`infra/scripts/deploy-targets.sh`](../../infra/scripts/deploy-targets.sh)가 합성 결과(`cdk.out`)에서 고른다. 템플릿에 `autobridge-<서비스>:none` 이미지가 있는 스택과, 그 스택에 기대는 스택을 뺀다. 이미지가 없으면 ECS 회로 차단기 · Lambda 생성이 실패하기 때문이다. 앱 CI가 SSM 태그를 쓰면 다음 infra 배포가 전부 배포한다.

```bash
cd infra
TAGS=(); while IFS= read -r l; do TAGS+=("$l"); done < <(bash scripts/image-tags.sh)   # 자격 증명 필요
npx cdk synth --quiet "${TAGS[@]}"
eval "$(bash scripts/deploy-targets.sh cdk.out)"; echo "deploy=$deploy"; echo "skip=$skip"
```

태그가 모두 `none`이면 `AutoBridge-Bootstrap` · `Network` · `Data` · `Compute` · `Web` · `Edge` · `IoT`만 배포되고 `Agent` · `Pipeline` · `Backend` · `AiServices` · `Ops`는 빠진다.

## 스모크

[`infra/e2e/smoke.sh`](../../infra/e2e/smoke.sh). 검사 항목은 [interfaces.md](interfaces.md#스모크가-보는-엔드포인트)에 있다.

| 레벨 | 검사 | 누가 돌림 |
|---|---|---|
| L0 | 화면 | infra(기본 스택만 배포됐을 때) · frontend |
| L1 | L0 + backend liveness · 로그인 전 401 · Google 로그인 시작 302 | infra(Backend까지 배포됐을 때) · backend |
| L2 | L1 + ai-api 연결 · 파이프라인 드라이런 · Agent Runtime READY · 가상 미터 현장 값 30초 이내 | infra(모든 스택) · ai |

L2는 AWS 자격(부른 부분의 배포 역할)이 있어야 한다. 로컬에서:

```bash
PUBLIC_URL=https://<도메인>   # infra/lib/config/env.ts의 PUBLIC_URL
LEVEL=1 PUBLIC_URL=$PUBLIC_URL bash infra/e2e/smoke.sh
LEVEL=2 HAS_AWS=true PUBLIC_URL=$PUBLIC_URL bash infra/e2e/smoke.sh   # AWS 자격 증명 필요
```

## 롤백

infra · frontend의 자동 롤백은 `main` 푸시 배포에서만, ai · backend는 수동 실행 배포에서도 돈다. infra · backend는 롤백 결과와 상관없이, ai는 되돌리기가 끝나면 `type:bug` 이슈를 만든다. frontend는 실행 요약에만 남긴다.

| 부분 | 언제 | 무엇을 |
|---|---|---|
| infra | 배포 실패 · 스모크 실패 | SSM `/autobridge/infra/deployed-ref`(스모크를 통과한 마지막 커밋)의 `infra/`를 지금 SSM 이미지 태그로 다시 배포. 실패 릴리스가 새로 만든 스택은 지우지 않고 이슈에 적음 |
| ai · backend | 배포 실패 · 스모크 실패 | 배포 전에 기록한 SSM 이미지 태그로 되돌리고 자기 스택을 다시 배포 |
| frontend | 스모크 실패 | `releases/CURRENT`에 있던 직전 SHA의 `index.html`로 전환 |

infra 롤백 기준이 없거나(`none` · 첫 배포) 기준 커밋에 CDK 앱이 없으면 자동 롤백을 하지 않는다. 이때는 [operations.md](operations.md#수동-복구)대로 고친다.

## 동결

레포 변수 `DEPLOY_FREEZE=true`면 `main` 푸시로 배포하지 않는다(검사는 돎). 수동 실행은 동결과 상관없이 돈다.

동결 중 `main` 실행도 성공으로 끝나므로 다음 실행의 비교 기준이 된다. 동결 중 들어간 변경은 동결을 푼 뒤 자동으로 다시 배포되지 않으므로, 필요한 부분은 수동 실행으로 배포한다(frontend는 다음 `frontend/` 변경 때).

## 수동 실행

Actions › ci › Run workflow에서 **Use workflow from: `main`** 을 고른다. 배포 job은 모두 `main` 실행에서만 돌기 때문에, 다른 브랜치에서 실행하면 성공으로 끝나도 아무것도 배포하지 않는다.

| 입력 | 값 |
|---|---|
| `component` | `ai` · `backend` · `frontend` · `infra` |
| `ref` | `main`에 있는 커밋 SHA (아니면 거부) |

| 부분 | 동작 |
|---|---|
| infra | 그 커밋의 `infra/`로 검사 → 배포 → 스모크 → 통과하면 `deployed-ref` 기록 |
| ai · backend | 그 커밋의 이미지(없으면 빌드)로 SSM 태그를 바꾸고 자기 스택 배포 → 스모크. CDK 코드는 지금 `main`의 것 |
| frontend | 다시 빌드하지 않고 `releases/<SHA>/index.html`로 전환만 |

수동 롤백이나 첫 배포에 쓴다([deploy.md](deploy.md)).

## PR 검사

- `cdk diff`: 계획 역할(`INFRA_PLAN_ROLE_ARN`)을 쓸 수 있는 PR(같은 레포 · Dependabot 아님)은 배포된 스택과 비교해 PR 댓글로, 그 밖은 base 커밋 합성 결과와 비교해 로그로 남긴다. base에만 있는 스택은 삭제로 적는다.
- `cdk diff`에 IAM · 보안 그룹 변경이 있으면 PR 라벨 `security-change`가 있어야 통과한다.
- 계약 OpenAPI는 oasdiff로 기준과 비교한다. 기준은 판 번호가 가장 큰 `contract-v*` 태그(PR 커밋에서 닿지 않는 태그도 봄)이고, 태그가 하나도 없으면 PR base 커밋이다. 깨지는 변경이면 `contract-change` 라벨이 있어야 통과한다. 태그가 없으면 base 브랜치에 먼저 합쳐진 깨지는 변경을 다음 PR이 알 수 없으므로, 레포를 처음 올린 뒤 바로 지금 계약 판의 태그를 단다([deploy.md](deploy.md#1-레포)).

## GitHub 역할

Bootstrap 스택([`infra/lib/stacks/bootstrap.ts`](../../infra/lib/stacks/bootstrap.ts))이 만든다. 모두 `aud=sts.amazonaws.com`, 세션 최대 1시간. 배포 역할은 자기 GitHub 환경(`main` 브랜치만 허용)의 토큰만 믿어, 한 부분의 job이 다른 부분 역할을 쓸 수 없다.

| 역할 | 신뢰 조건 sub | 권한 |
|---|---|---|
| `autobridge-deploy-infra` | `repo:<조직>/autobridge:environment:aws-infra` | CDK 역할(deploy · file-publishing · image-publishing · lookup) assume · 이미지 태그 읽기 · `deployed-ref` 읽기 · 쓰기 · `AutoBridge-*` DescribeStacks · 스모크 L2 |
| `autobridge-deploy-backend` | `…:environment:aws-backend` | ECR push(`autobridge-backend`) · `/autobridge/backend/*` 쓰기 · 이미지 태그 읽기(GetParameter · GetParameters) · CDK 역할 assume · `AutoBridge-*` DescribeStacks |
| `autobridge-deploy-ai` | `…:environment:aws-ai` | ECR push(ai 5개) · `/autobridge/{ai-api,edge,meter,steps,agent-runtime}/*` 쓰기 · 이미지 태그 읽기(GetParameter · GetParameters) · CDK 역할 assume · `AutoBridge-AiServices` · `AutoBridge-Pipeline` · `AutoBridge-Agent` DescribeStacks(배포 전 스택 확인) · 스모크 L2 |
| `autobridge-deploy-frontend` | `…:environment:aws-frontend` | 웹 버킷(`autobridge-web*`) 읽기 · 쓰기 · CloudFront 무효화 |
| `autobridge-ci-eval` | `…:pull_request` | Bedrock 호출 · 데이터 버킷 `eval/manuals/*` 읽기 (ai 정확도 회귀) |
| `autobridge-ci-plan` | `…:pull_request` | CDK lookup 역할 assume · CloudFormation 읽기 · 이미지 태그 읽기 (`cdk diff`) |

스모크 L2 권한: 상태 머신 · Runtime 목록 조회, `autobridge-pipeline` 실행 · 조회, `autobridge_telemetry` Query, `/autobridge/meter-devices` 읽기.

레포가 immutable subject를 쓰면 sub가 `repo:<조직>@<조직 ID>/autobridge@<레포 ID>:…`이다. 컨텍스트 `autobridge:githubRepoId`로 레포 ID를 주면 두 형식을 모두 믿는다([deploy.md](deploy.md#2-oidc-sub-확인)).
