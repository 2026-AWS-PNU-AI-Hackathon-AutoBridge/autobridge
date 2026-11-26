# 첫 배포

빈 GitHub 레포와 AWS 계정에서 처음 배포하는 순서이다. 이후 배포는 `main`에 합칠 때 CI가 한다([ci-cd.md](ci-cd.md)).

필요한 것:

- GitHub 조직 관리자 권한의 `gh` 로그인(scope `admin:org` · `repo` · `project` · `workflow`), `jq`
- AWS 관리자 자격 증명(Bootstrap 스택 · 초깃값 · 비밀에만 씀), Node(`infra/.nvmrc`)
- DuckDNS 도메인과 토큰, Google Cloud 프로젝트(로그인용 OAuth 클라이언트)

다른 조직 · 도메인 · 리전에 배포하면 먼저 [configuration.md](configuration.md#다른-계정에-배포할-때-바꿀-값)의 값을 바꿔 커밋한다. 특히 화면 주소 `PUBLIC_URL`(`infra/lib/config/env.ts` · `infra/edge/Caddyfile` · `github.sh` 기본값)은 레포에 예시 값(`https://autobridge-ai.duckdns.org`)이 들어 있으므로, 배포하면 생길 자기 도메인으로 바꾼다.

## 1. 레포

빈 레포에 추적 파일을 한 커밋으로 올리고, 같은 커밋을 `main` · `develop` 두 브랜치로 push한다. 레포 이름은 `bootstrap.ts`의 `GITHUB_REPO`(기본 `autobridge`)와 같아야 한다.

```bash
ORG=<조직> bash infra/setup/github.sh      # 레포가 없으면 빈 공개 레포만 만들고 멈춤

git checkout --orphan release && git commit -m "chore: AutoBridge"   # 추적 파일 전체를 한 커밋으로
git remote add origin https://github.com/<조직>/autobridge.git
git push origin release:main && git push origin release:develop

ORG=<조직> bash infra/setup/github.sh      # 팀 · 라벨 · 브랜치 규칙 · 환경 aws-* · 보드 · DEPLOY_FREEZE=true
```

- 브랜치 규칙은 첫 push 뒤에 걸어야 push가 막히지 않으므로 두 번째 실행에서 만든다. 팀원은 `TEAM_MEMBERS='{"FE":"<login>","BE":"<login>","AI":"<login>"}'`(키의 앞글자 FE · BE · AI로 팀을 고름)로 함께 넣을 수 있다.
- 첫 push로 도는 `main` 실행에서는 아직 레포 변수(역할 ARN)가 없어 배포 job이 건너뛰거나 실패할 수 있다. 배포는 아래 7단계부터 수동 실행으로 한다.
- 스크립트 끝에 OIDC sub 형식과 레포 ID가 나온다(2단계).

계약 비교(oasdiff)의 기준이 되도록 지금 계약 판을 태그로 올린다. 태그는 `docs/contracts/openapi.public.json` · `openapi.internal.json`의 `info.version`과 같아야 하고, `develop`에 있는 커밋에 단다. 태그가 없으면 PR 검사는 PR base 커밋과 비교한다.

```bash
v=$(jq -r .info.version docs/contracts/openapi.public.json)
git tag "contract-v$v" origin/develop && git push origin "contract-v$v"   # contract-release가 GitHub 릴리스를 만듦
```

## 2. OIDC sub 확인

```bash
gh api repos/<조직>/autobridge/actions/oidc/customization/sub
```

sub 형식에 `<레포>@<레포 ID>`가 들어가면(immutable subject) Bootstrap 역할이 레포 ID 형식도 믿어야 한다. `infra/cdk.json`의 `context`에 `"autobridge:githubRepoId": "<레포 ID>"`를 넣어 커밋한다. infra CI도 Bootstrap 스택을 다시 배포하므로 명령줄 `-c`로만 넘기면 다음 CI 배포에서 그 신뢰 조건이 빠진다.

## 3. Bootstrap

관리자 자격으로, 레포 최상위에서:

```bash
cd infra && npm ci
npx cdk bootstrap aws://<계정>/ap-northeast-2        # 계정 · 리전에 한 번
npx cdk deploy AutoBridge-Bootstrap
```

- 계정에 GitHub OIDC 공급자(`token.actions.githubusercontent.com`)가 이미 있으면 그대로 가져다 쓴다(`cdk.json` `autobridge:importGithubOidc=true`). 없으면 `false`로 바꿔 새로 만든다.
- 역할 이름(`autobridge-deploy-*` · `autobridge-ci-*`)을 다른 프로젝트가 쓰고 있지 않은지 확인한다. 배포 뒤 `aws iam get-role --role-name autobridge-deploy-infra`의 신뢰 조건에 `environment:aws-infra`가 있어야 한다.
- 출력: 역할 ARN 6개(`*RoleArn`) · `EdgeIp`.

## 4. SSM 초깃값

infra 배포는 이미지 태그 파라미터 6개와 롤백 기준이 있어야 돈다. 이미 있으면 그대로 둔다.

```bash
for s in backend ai-api edge meter steps agent-runtime; do
  aws ssm put-parameter --name /autobridge/$s/image-tag --type String --value none 2>/dev/null || true
done
aws ssm put-parameter --name /autobridge/infra/deployed-ref --type String --value none --overwrite
```

## 5. 도메인 · 비밀

Bootstrap 출력 `EdgeIp`로 DuckDNS A 레코드를 맞춘다. `<DuckDNS 이름>`은 `PUBLIC_URL`(`infra/lib/config/env.ts`)의 `.duckdns.org` 앞부분이다. 응답이 `OK`여야 한다.

```bash
curl "https://www.duckdns.org/update?domains=<DuckDNS 이름>&token=<토큰>&ip=<EdgeIp>"
```

[Google OAuth](#google-oauth)대로 클라이언트를 만든 뒤 사람이 넣는 비밀 3개를 채운다.

```bash
aws secretsmanager put-secret-value --secret-id autobridge/google-oauth \
  --secret-string '{"GOOGLE_CLIENT_ID":"…","GOOGLE_CLIENT_SECRET":"…"}'
aws secretsmanager put-secret-value --secret-id autobridge/admin-emails --secret-string 'admin@example.com'
aws secretsmanager put-secret-value --secret-id autobridge/duckdns-token --secret-string '<토큰>'
```

## 6. 레포 변수

Bootstrap 출력의 역할 ARN으로 `github.sh`를 다시 실행한다.

```bash
ORG=<조직> FRONTEND_DEPLOY_ROLE_ARN=… BACKEND_DEPLOY_ROLE_ARN=… AI_DEPLOY_ROLE_ARN=… INFRA_DEPLOY_ROLE_ARN=… \
  AI_EVAL_ROLE_ARN=… INFRA_PLAN_ROLE_ARN=… bash infra/setup/github.sh
```

## 7. infra (기본 스택)

Actions › ci › Run workflow — Use workflow from: `main`, `component=infra`, `ref=<main 커밋 SHA>`. 다른 브랜치를 고르면 배포 job이 돌지 않는다.

이미지 태그가 모두 `none`이라 Bootstrap · Network · Data · Compute · Web · Edge · IoT만 배포되고 스모크 L0가 돈다. 입구 EC2가 도메인이 자기 IP를 가리킬 때까지 기다린 뒤 Caddy를 띄우고 인증서를 받는다.

```bash
curl -sI https://<도메인>/     # 화면이 아직 없으면 403 · 404 (CloudFront 응답)
```

## 8. 운영 목록

Data 스택이 만든 SSM 목록에 값을 넣는다([operations.md](operations.md#운영-값-바꾸기)). 비어 있으면 관리자(`autobridge/admin-emails`)만 로그인할 수 있고, 스모크 L2는 현장 값 검사를 건너뛴다.

```bash
aws ssm put-parameter --name /autobridge/meter-devices --type String --overwrite --value 'dev_demo_meter_1'
aws ssm put-parameter --name /autobridge/allowed-domains --type String --overwrite --value 'example.com'
```

## 9. 앱 이미지

같은 SHA로 `component=ai`, 이어서 `component=backend`를 실행한다. 이미지가 ECR에 올라가고 SSM 이미지 태그가 그 SHA로 바뀐다. 앱 스택이 아직 없으므로 이 단계의 `cdk deploy`는 건너뛴다(배포 역할이 `DescribeStacks`로 자기 스택이 있는지 먼저 본다). 10단계 뒤부터는 ai · backend CI가 자기 스택을 직접 배포 · 스모크 · 롤백한다.

## 10. infra (전체)

`component=infra`를 다시 실행한다. 태그가 모두 있어 Agent · Pipeline · Backend · AiServices · Ops까지 배포되고 스모크 L2가 돈다. 통과하면 그 커밋이 `/autobridge/infra/deployed-ref`에 기록된다.

## 11. frontend 변수

Web 스택 출력으로 레포 변수를 채운다.

```bash
WEB_BUCKET=<WebBucket> CF_DISTRIBUTION_ID=<CfDistributionId> ORG=<조직> bash infra/setup/github.sh
```

## 12. 동결 풀기 · 화면

로그인 · 스모크 L2가 정상이면 자동 배포를 켠다.

```bash
gh variable set DEPLOY_FREEZE -R <조직>/autobridge --body false
```

이후로는 `main`에 합칠 때마다 바뀐 부분이 배포된다. 화면은 `frontend/`가 바뀐 커밋이 `main`에 들어갈 때 처음 빌드 · 배포된다. 수동 실행 `component=frontend`는 빌드하지 않고 이미 올라간 `releases/<SHA>/index.html`로 전환만 하므로 첫 배포에는 쓸 수 없다.

## Google OAuth

Google Cloud 콘솔 › Google Auth Platform에서 만든다. 값은 레포에 두지 않는다.

- 대상: 외부. 게시 상태가 "테스트"면 등록한 테스트 사용자만 로그인된다. backend 허용 목록이 실제 접근 제어이므로 "프로덕션"으로 게시해도 된다.
- scope: `openid` · `email` · `profile`
- 클라이언트 유형: 웹 애플리케이션
  - 승인된 JavaScript 원본: `https://<도메인>` · `http://localhost:3000`
  - 승인된 리디렉션 URI: `https://<도메인>/api/login/oauth2/code/google`
- 보안 비밀은 만들 때 한 번만 보인다. 잃어버리면 같은 클라이언트에 새 보안 비밀을 추가해 `autobridge/google-oauth`에 다시 넣고 backend를 새로 배포한다.
